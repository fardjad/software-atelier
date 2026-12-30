/** One round of a listener: says that its agent is there, and claims work for it. */
import { LISTENING_TTL_MS } from "../../application/agents/index.ts";
import {
  InitiativeNotFoundError,
  NoInitiativeError,
} from "../../application/workspace/index.ts";
import {
  type ListenRequest,
  type ListenResponse,
  listenRequestSchema,
} from "../protocol/listener.ts";
import type { UseCases } from "../shared/atelier.ts";
import { listenAgainCommand } from "../shared/command-line.ts";

async function listOfInitiatives(useCases: UseCases): Promise<string> {
  const [known, refused] = await Promise.all([
    useCases.manageInitiatives.listInitiatives(),
    useCases.manageInitiatives.listRefusedInitiatives(),
  ]);
  const names = known.map((i) => `${i.id} (${i.title})`);
  return [
    names.length > 0
      ? `There are: ${names.join(", ")}.`
      : "This workspace has none.",
    ...refused.map((r) => r.reason),
  ].join(" ");
}

export function listenRoute(options: {
  readonly useCases: UseCases;
  readonly session: string;
  readonly codeChanged: () => boolean;
  readonly extensionFailures: readonly string[];
}) {
  const { useCases, extensionFailures } = options;
  /** When each listener was last announced, which saves a file. */
  const announced = new Map<string, { claim: string; at: number }>();

  async function round(request: ListenRequest): Promise<ListenResponse> {
    const { initiative, localName, roles, target, agent: agentId } = request;
    if (!initiative) {
      throw new Error(
        `Say with --initiative for which initiative the agent works. ${await listOfInitiatives(useCases)}`,
      );
    }
    await useCases.checkVersions.checkVersions();
    const found = await useCases.manageInitiatives.findInitiative(
      localName ?? initiative,
    );
    if (!found) {
      const others = await useCases.manageInitiatives.listInitiatives();
      if (!localName && others.length > 0) {
        throw new Error(
          `There is no initiative "${initiative}". ${await listOfInitiatives(useCases)}`,
        );
      }
      const sameId = others.some((i) => i.id === initiative);
      return {
        kind: "waiting",
        message: !localName
          ? `This workspace has no initiative yet. Waiting for "${initiative}".`
          : sameId
            ? `Another initiative has the id "${initiative}" now. Waiting for the one from before. Start the listener again to work for the new one.`
            : `The initiative "${initiative}" is not here now, for example because of another branch. Waiting until it is back.`,
      };
    }
    const agent = {
      id: agentId,
      name: request.name?.trim() || agentId,
      ...(roles ? { roles } : {}),
      ...(target ? { target } : {}),
    };
    const own = { ...agent, initiativeId: found.id };
    const key = JSON.stringify(own);
    const last = announced.get(key);
    // A listener that starts again, and one with new work to wait for, is announced at once.
    if (
      last?.claim !== request.claimRequest ||
      Date.now() - last.at > LISTENING_TTL_MS / 3
    ) {
      await useCases.manageExternalAgents.announceExternalAgent(own);
      announced.set(key, { claim: request.claimRequest, at: Date.now() });
    }
    const heldBack: string[] = [];
    const state = {
      initiative: { id: found.id, localName: found.localName },
      heldBack,
      warnings: [...extensionFailures],
    };
    const claimed = await useCases.claimTasks.claimNext(
      target,
      request.claimForMs,
      (initiativeId) => heldBack.push(initiativeId),
      {
        external: true,
        initiativeId: found.id,
        agent: agentId,
        ...(roles ? { roles } : {}),
      },
      undefined,
      `clm-${request.claimRequest}`,
    );
    if (!claimed) return { kind: "nothing", ...state };
    const payload = {
      ...claimed.signal,
      claimId: claimed.claimId,
      // Other agents can have the rest of the signal.
      tasks: claimed.tasks,
      ...(claimed.together.length > 0
        ? {
            together: claimed.together.map((work) => ({
              id: work.signal.id,
              tasks: work.tasks,
            })),
          }
        : {}),
      ...(claimed.contextBundle
        ? { contextBundle: claimed.contextBundle }
        : {}),
      nextStep: {
        initiative: `Add --initiative ${claimed.signal.initiativeId} to every command that reads or changes this initiative.`,
        finish: `atelier finish <task-id>... --claim ${claimed.claimId} --as done|failed|skipped --summary "..."`,
        waitForUser: `atelier finish <task-id>... --claim ${claimed.claimId} --waits-for <collection>/<id> (repeat it for several records)`,
        finishAll: `atelier signal finish ${claimed.signal.id} --claim ${claimed.claimId} --summary "..."`,
        renew: `atelier signal renew ${claimed.signal.id} --claim ${claimed.claimId}`,
        listenAgain: listenAgainCommand(
          request.workspace,
          target,
          // With what the user changed in the meantime.
          await useCases.manageExternalAgents.announceExternalAgent(own),
        ),
      },
    };
    return { kind: "claimed", payload: JSON.stringify(payload), ...state };
  }

  return async function handleListen(request: Request): Promise<Response> {
    const answer = async (): Promise<ListenResponse> => {
      const asked = listenRequestSchema.parse(await request.json());
      // It can have restarted, or its code or an extension changed since the listener looked.
      if (asked.session !== options.session || options.codeChanged()) {
        return { kind: "retry" };
      }
      return useCases.contentChanges.asCommand(() => round(asked));
    };
    try {
      return Response.json(await answer());
    } catch (error) {
      // The branch changed just now. The next round says so.
      if (
        error instanceof InitiativeNotFoundError ||
        error instanceof NoInitiativeError
      ) {
        return Response.json({ kind: "retry" });
      }
      const message = error instanceof Error ? error.message : String(error);
      return Response.json({ kind: "refused", error: message });
    }
  };
}
