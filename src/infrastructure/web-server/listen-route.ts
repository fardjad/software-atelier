/** One round of a listener: says that its agent is there, and claims work for it. */
import type { Caller } from "../../application/access/index.ts";
import { LISTENING_TTL_MS } from "../../application/agents/index.ts";
import {
  InitiativeNotFoundError,
  NoInitiativeError,
} from "../../application/workspace/index.ts";
import { externalAgentIdOf } from "../../model/index.ts";
import {
  type ListenRequest,
  type ListenResponse,
  listenRequestSchema,
} from "../protocol/listener.ts";
import type { UseCases } from "../shared/atelier.ts";
import { listenAgainCommand } from "../shared/command-line.ts";
import type { Gate } from "./gate.ts";
import { needOfCommand } from "./needs.ts";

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
  readonly gate: Gate;
  readonly useCases: UseCases;
  readonly session: string;
  readonly codeChanged: () => boolean;
  readonly warnings: () => readonly string[];
}) {
  const { useCases, warnings, gate } = options;
  /** When each listener was last announced, which saves a file. */
  const announced = new Map<string, { claim: string; at: number }>();

  async function round(
    request: ListenRequest,
    caller: Caller,
  ): Promise<ListenResponse> {
    const need = needOfCommand("listen");
    gate.check(caller, need);
    const { initiative, localName, roles, target, agent: agentId } = request;
    if (!initiative) {
      throw new Error(
        `Say with --initiative for which initiative the agent works. ${await listOfInitiatives(useCases)}`,
      );
    }
    await useCases.checkVersions.checkVersions();
    const there = await useCases.manageInitiatives.findInitiative(
      localName ?? initiative,
    );
    // One that somebody may not see is not there for them.
    const found = gate.allows(caller, need, there) ? there : null;
    if (!found) {
      const others = await useCases.manageInitiatives.listInitiatives();
      // Somebody created it just now, after the look above.
      if (!there && !localName && others.some((i) => i.id === initiative)) {
        return { kind: "retry" };
      }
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
    const owner = caller.actor;
    const id = externalAgentIdOf(agentId, owner.actorId);
    const agent = {
      id,
      name: request.name?.trim() || agentId,
      owner: { actorId: owner.actorId, name: owner.name },
      ...(request.shared ? { shared: true as const } : {}),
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
      warnings: [...warnings()],
    };
    const claimed = await useCases.claimTasks.claimNext(
      target,
      request.claimForMs,
      (initiativeId) => heldBack.push(initiativeId),
      {
        external: true,
        initiativeId: found.id,
        agent: id,
        ...(roles ? { roles } : {}),
        actor: { ...owner, says: agentId },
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
        sendMore: `Add --task ${claimed.tasks.map((t) => t.id).join(" --task ")} to a command that sends more work, such as operation run.`,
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

  return async function handleListen(
    request: Request,
    caller: Caller,
  ): Promise<Response> {
    const answer = async (): Promise<ListenResponse> => {
      const asked = listenRequestSchema.parse(await request.json());
      // It can have restarted, or its code or an extension changed since the listener looked.
      if (asked.session !== options.session || options.codeChanged()) {
        return { kind: "retry" };
      }
      return gate.asCommand(caller, null, () => round(asked, caller));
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
