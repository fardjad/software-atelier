import { dlopen } from "bun:ffi";
import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { trialMachine } from "../../scripts/trial-machine.ts";
import { memoryDisk } from "../support/memory-disk.ts";
import { FOUND, useSecrets } from "../support/secret-steps.ts";

/** Each test has a message bus of its own, so none reaches the password store of your account. */
const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0).reverse()) await clean();
});

const MODULE = join(
  import.meta.dir,
  "../../src/infrastructure/adapters/secret-store.ts",
);

const STEPS = join(import.meta.dir, "../support/secret-steps.ts");

async function runtimeFolder(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "atelier-bus-"));
  cleanups.push(() => rm(folder, { recursive: true, force: true }));
  return folder;
}

/** Uses the store in a process of its own, because the library remembers where it is. */
async function use(
  runtime: string,
  options: {
    readonly inTerminal?: boolean;
    readonly env?: Record<string, string>;
  } = {},
): Promise<string> {
  const place = {
    inTerminal: options.inTerminal ?? false,
    runtimeFolder: runtime,
  };
  const code = `
    const { systemSecretStore } = await import(${JSON.stringify(MODULE)});
    const { useSecrets } = await import(${JSON.stringify(STEPS)});
    const store = systemSecretStore(${JSON.stringify(place)});
    try {
      console.log(JSON.stringify(await useSecrets(store)));
    } catch (err) {
      console.log(err.name + ": " + err.message);
    }`;
  const child = Bun.spawn([process.execPath, "-e", code], {
    env: { PATH: process.env.PATH ?? "", HOME: runtime, ...options.env },
    stdout: "pipe",
    stderr: "inherit",
  });
  return (await new Response(child.stdout).text()).trim();
}

const WRONG = { DBUS_SESSION_BUS_ADDRESS: "unix:path=/nonexistent" };

async function startBus(runtime: string): Promise<void> {
  const services = join(runtime, "no-services");
  await mkdir(services);
  const config = join(runtime, "bus.conf");
  // It starts no service of this machine, such as its real password store.
  await Bun.write(
    config,
    `<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN" "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig><type>session</type><listen>unix:path=${join(runtime, "bus")}</listen><servicedir>${services}</servicedir>
<policy context="default"><allow send_destination="*" eavesdrop="true"/><allow eavesdrop="true"/><allow own="*"/></policy></busconfig>`,
  );
  const child = Bun.spawn(
    ["dbus-daemon", `--config-file=${config}`, "--nofork", "--print-address"],
    { stdout: "pipe", stderr: "ignore" },
  );
  cleanups.push(async () => {
    child.kill();
    await child.exited;
  });
  // The first line means that it is ready.
  await child.stdout.getReader().read();
}

/** Only Linux has these programs. Windows and macOS always have their password store. */
const has = (...programs: string[]) =>
  process.platform === "linux" && programs.every((p) => Bun.which(p));

/** Without this library, a machine has no password store at all. */
const hasLibrary = (() => {
  if (process.platform !== "linux") return false;
  try {
    dlopen("libsecret-1.so.0", {
      secret_service_get_type: { args: [], returns: "u64" },
    }).close();
    return true;
  } catch {
    return false;
  }
})();

test("the store of the tests keeps, replaces, and deletes", async () => {
  const { secrets } = trialMachine("/trial", { disk: memoryDisk() });
  expect(await useSecrets(secrets)).toEqual(FOUND);
});

test.if(process.platform === "linux")(
  "without a message bus, there is no password store",
  async () => {
    const said = await use(await runtimeFolder());
    expect(said).toStartWith("MissingSecretStoreError");
  },
);

test.if(hasLibrary)(
  "a store that is there but does not open is not a missing one",
  async () => {
    const runtime = await runtimeFolder();
    const server = await new Promise<Server>((resolve) => {
      const s = createServer((socket) => socket.destroy());
      s.listen(join(runtime, "bus"), () => resolve(s));
    });
    cleanups.push(async () => server.close());
    const said = await use(runtime);
    expect(said).toStartWith("Error: Your password store is there");
  },
);

test.if(has("dbus-daemon"))(
  "a bus without the service has no password store",
  async () => {
    const runtime = await runtimeFolder();
    await startBus(runtime);
    expect(await use(runtime)).toStartWith("MissingSecretStoreError");
  },
);

test.if(hasLibrary && has("dbus-daemon", "gnome-keyring-daemon"))(
  "a real store does the same as the one of the tests, and no variable hides it",
  async () => {
    const runtime = await runtimeFolder();
    await startBus(runtime);
    const keyring = Bun.spawn(
      [
        "gnome-keyring-daemon",
        "--foreground",
        "--unlock",
        "--components=secrets",
      ],
      {
        env: {
          PATH: process.env.PATH ?? "",
          HOME: runtime,
          XDG_RUNTIME_DIR: runtime,
          DBUS_SESSION_BUS_ADDRESS: `unix:path=${join(runtime, "bus")}`,
        },
        stdin: new Blob(["password"]),
        stdout: "ignore",
        stderr: "ignore",
      },
    );
    cleanups.push(async () => {
      keyring.kill();
      await keyring.exited;
    });
    const saved = JSON.stringify(FOUND);
    let said = "";
    for (let i = 0; i < 40 && said !== saved; i++) {
      said = await use(runtime);
      if (said !== saved) await Bun.sleep(100);
    }
    expect(said).toBe(saved);
    expect(await use(runtime, { env: WRONG })).toBe(saved);
    // In a terminal, you chose the variable yourself.
    expect(await use(runtime, { env: WRONG, inTerminal: true })).toStartWith(
      "MissingSecretStoreError",
    );
  },
);
