/** `atelier listen`: waits for work for an agent of the user, and prints it. */
import { LISTENING_TTL_MS } from "../../application/agents/index.ts";
import {
  InitiativeNotFoundError,
  NoInitiativeError,
} from "../../application/workspace/index.ts";
import type { SignalTarget } from "../../model/index.ts";
import {
  extensionFilesVersion,
  isAbandoned,
  restartProcess,
} from "../adapters/extensions/restart-on-fix.ts";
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

export async function runListener(options: {
  readonly useCases: UseCases;
  readonly workspaceDir: string;
  /** What `--workspace` said, to name it again in the next command. */
  readonly workspaceFlag: string | undefined;
  readonly initiativeId: string | undefined;
  readonly agentId: string | undefined;
  readonly name: string | undefined;
  readonly roles: string[] | undefined;
  readonly target: SignalTarget | undefined;
  readonly once: boolean;
  readonly claimForMs: number | undefined;
}): Promise<void> {
  const {
    useCases,
    workspaceDir,
    workspaceFlag,
    initiativeId,
    agentId,
    roles,
    target,
    once,
    claimForMs,
  } = options;
  if (!agentId) {
    throw new Error(
      "Say which agent listens, so that the user can choose it: atelier listen --agent claude-code --initiative <id> --once. Add --role <role> if it does not take all roles.",
    );
  }
  if (!initiativeId) {
    throw new Error(
      `Say with --initiative for which initiative the agent works. ${await listOfInitiatives(useCases)}`,
    );
  }
  const agent = {
    id: agentId,
    name: options.name?.trim() || agentId,
    ...(roles ? { roles } : {}),
    ...(target ? { target } : {}),
  };
  let announcedAt = 0;
  const warned = new Set<string>();
  const loadedVersion = extensionFilesVersion(workspaceDir);
  let heldBack = false;
  /** Its local name, so that another initiative with the same id does not get this agent. */
  let localName: string | undefined;
  let saidThatItWaits = false;
  for (;;) {
    if (isAbandoned()) return;
    if (heldBack && extensionFilesVersion(workspaceDir) !== loadedVersion) {
      await Bun.sleep(300); // Let an editor finish saving.
      console.error("[atelier] An extension changed. Loading it again.");
      await restartProcess();
    }
    heldBack = false;
    await useCases.checkVersions.checkVersions();
    const found = await useCases.manageInitiatives.findInitiative(
      localName ?? initiativeId,
    );
    if (!found) {
      const others = await useCases.manageInitiatives.listInitiatives();
      if (!localName && others.length > 0) {
        throw new Error(
          `There is no initiative "${initiativeId}". ${await listOfInitiatives(useCases)}`,
        );
      }
      if (!saidThatItWaits) {
        const sameId = others.some((i) => i.id === initiativeId);
        console.error(
          !localName
            ? `[atelier] This workspace has no initiative yet. Waiting for "${initiativeId}".`
            : sameId
              ? `[atelier] Another initiative has the id "${initiativeId}" now. Waiting for the one from before. Start the listener again to work for the new one.`
              : `[atelier] The initiative "${initiativeId}" is not here now, for example because of another branch. Waiting until it is back.`,
        );
      }
      saidThatItWaits = true;
      await Bun.sleep(400);
      continue;
    }
    if (saidThatItWaits) {
      console.error(`[atelier] The initiative "${found.id}" is here.`);
      saidThatItWaits = false;
    }
    localName = found.localName;
    const own = { ...agent, initiativeId: found.id };
    const claim = async () => {
      if (Date.now() - announcedAt > LISTENING_TTL_MS / 3) {
        await useCases.manageExternalAgents.announceExternalAgent(own);
        announcedAt = Date.now();
      }
      return useCases.claimTasks.claimNext(
        target,
        claimForMs,
        (initiativeId) => {
          heldBack = true;
          if (warned.has(initiativeId)) return;
          warned.add(initiativeId);
          console.error(
            `[atelier] Work from initiative "${initiativeId}" is held back because its Playbook is not loaded. It continues when the extension that provides it is fixed.`,
          );
        },
        {
          external: true,
          initiativeId: own.initiativeId,
          agent: agent.id,
          ...(roles ? { roles } : {}),
        },
      );
    };
    const claimed = await claim().catch((err: unknown) => {
      // The branch changed just now. The next round says so.
      if (
        err instanceof InitiativeNotFoundError ||
        err instanceof NoInitiativeError
      )
        return null;
      throw err;
    });
    if (claimed) {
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
            workspaceFlag,
            target,
            // With what the user changed in the meantime.
            await useCases.manageExternalAgents.announceExternalAgent(own),
          ),
        },
      };
      console.log(JSON.stringify(payload));
      if (once) return;
    }
    await Bun.sleep(400);
  }
}
