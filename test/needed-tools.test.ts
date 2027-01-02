/** What Atelier does if a program is missing that an agent needs. */
import { afterEach, describe, expect, test } from "bun:test";
import {
  type SystemFacts,
  systemName,
} from "../src/infrastructure/adapters/system-name.ts";
import {
  createToolSearch,
  type SearchedMachine,
} from "../src/infrastructure/controller/tool-search.ts";
import {
  missingToolsText,
  type NeededTool,
} from "../src/infrastructure/shared/needed-tools.ts";
import { cleanUpAgents, setUpAgents } from "./support/agent-harness.ts";
import { aMoment, until } from "./support/turns.ts";

afterEach(cleanUpAgents);

const SYSTEMS: Readonly<Record<string, Partial<SystemFacts>>> = {
  "Windows 11 Pro (10.0.26200) on x64": {
    platform: "win32",
    version: "Windows 11 Pro",
    release: "10.0.26200",
    machine: "x86_64",
  },
  "macOS 26.2 on arm64": {
    platform: "darwin",
    machine: "arm64",
    read: () =>
      "<key>ProductVersion</key>\n\t<string>26.2</string>\n<key>x</key>",
  },
  "Linux, Ubuntu 24.04.3 LTS (like debian), on arm64": {
    platform: "linux",
    machine: "aarch64",
    read: () => 'PRETTY_NAME="Ubuntu 24.04.3 LTS"\nID=ubuntu\nID_LIKE=debian\n',
  },
  "Linux, an unknown distribution, on x64": { platform: "linux" },
};

test("the text names what is missing and the system, and no way to install it", () => {
  for (const [name, facts] of Object.entries(SYSTEMS)) {
    const system = systemName({
      platform: "linux",
      version: "#1 SMP",
      release: "1.0",
      machine: "x86_64",
      read: () => "",
      ...facts,
    });
    expect(system).toBe(name);
    const texts = [
      missingToolsText(["shell"], system),
      missingToolsText(["ripgrep", "fd"], system),
    ];
    const shell =
      facts.platform === "win32" ? "Git Bash" : "A shell such as bash";
    expect(texts).toEqual([
      `${shell} is missing, so this agent cannot run commands. The system is ${name}. You can ask an AI how to install it`,
      `ripgrep and fd are missing, so this agent cannot search files. The system is ${name}. You can ask an AI how to install them`,
    ]);
    expect(texts.join()).not.toMatch(/winget|brew|apt|pacman|http/);
  }
});

describe("the search", () => {
  /** A machine on which only these files are. `git` says where its shell is. */
  const searchOn = (
    platform: NodeJS.Platform,
    files: readonly string[],
    more: Partial<SearchedMachine> = {},
  ) => {
    const isWindows = platform === "win32";
    const [separator, slash] = isWindows ? [";", "\\"] : [":", "/"];
    const machine: SearchedMachine = {
      platform,
      env: { PATH: isWindows ? "C:\\Windows\\System32" : "/usr/bin" },
      exists: (path) => files.includes(path),
      which: (name, path) =>
        path
          .split(separator)
          .map((folder) => folder + slash + name)
          .find((file) => files.includes(file)) ?? null,
      run: async () => "",
      savedPath: () => "",
      ...more,
    };
    return createToolSearch(machine, () => "a test");
  };

  test("finds the other names that Pi knows, on Linux and macOS", async () => {
    expect(await searchOn("linux", []).missing()).toEqual([
      "shell",
      "ripgrep",
      "fd",
    ]);
    const files = ["/usr/bin/sh", "/usr/bin/rg", "/usr/bin/fdfind"];
    expect(await searchOn("linux", files).missing()).toEqual([]);
    expect(
      await searchOn("darwin", ["/bin/bash", "/usr/bin/fd"]).missing(),
    ).toEqual(["ripgrep"]);
  });

  test("does not count the Bash of WSL on Windows", async () => {
    const wsl = [
      "C:\\Windows\\System32\\bash.exe",
      "C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\bash.exe",
    ];
    const other = "D:\\msys64\\usr\\bin\\bash.exe";
    const shellIn = async (folders: string, files: readonly string[]) =>
      !(
        await searchOn("win32", files, { env: { PATH: folders } }).missing()
      ).includes("shell");
    for (const file of wsl) {
      const folder = file.replace("\\bash.exe", "");
      expect(await shellIn(folder, [file])).toBe(false);
      // Pi takes the first one, so this would also run in WSL.
      expect(
        await shellIn(`${folder};D:\\msys64\\usr\\bin`, [file, other]),
      ).toBe(false);
    }
    expect(await shellIn("D:\\msys64\\usr\\bin", [other])).toBe(true);
  });

  test("finds Git Bash in its folder, and through Git in any other one", async () => {
    const env = { PATH: "D:\\Git\\cmd", ProgramFiles: "C:\\Program Files" };
    const usual = "C:\\Program Files\\Git\\bin\\bash.exe";
    expect(await searchOn("win32", [usual], { env }).missing()).not.toContain(
      "shell",
    );
    const files = ["D:\\Git\\cmd\\git.exe", "D:\\Git\\bin\\bash.exe"];
    const run = async (command: readonly string[]) =>
      command.join(" ") === "D:\\Git\\cmd\\git.exe var GIT_SHELL_PATH"
        ? "D:/Git/usr/bin/sh.exe\n"
        : "";
    expect(
      await searchOn("win32", files, { env, run }).missing(),
    ).not.toContain("shell");
  });

  test("adds the folders that are new in the settings of Windows, and keeps its own", async () => {
    const env = { PATH: "C:\\Windows\\System32;C:\\nvm\\v24" };
    let saved = "c:\\windows\\system32\\;";
    const search = searchOn("win32", ["C:\\tools\\rg.exe"], {
      env,
      savedPath: () => saved,
    });
    expect(await search.missing()).toContain("ripgrep");
    expect(env.PATH).toBe("C:\\Windows\\System32;C:\\nvm\\v24");
    saved += "C:\\tools";
    for (let i = 0; i < 2; i++) {
      expect(await search.missing()).not.toContain("ripgrep");
      expect(env.PATH).toBe("C:\\Windows\\System32;C:\\nvm\\v24;C:\\tools");
    }
  });
});

describe("a task", () => {
  const start = async (shell: boolean, missing: readonly NeededTool[]) => {
    const web = await setUpAgents();
    await web.user.manageRoles.changeSharedSettings(
      ["hyperagentic.editor"],
      () => ({ shell, min: 1 }),
    );
    let now = missing;
    const sent = await web.comment("Shorten it");
    const logged: string[] = [];
    const running = web.connect({}, undefined, undefined, {
      tools: { missing: async () => now, system: () => "a test" },
      log: (text) => logged.push(text),
    });
    return {
      ...web,
      ...running,
      sent,
      logged,
      install: () => {
        now = [];
      },
      problem: () =>
        running.controller.state().problems["hyperagentic.editor"] ?? "",
    };
  };

  for (const [shell, missing, text] of [
    [true, "shell", "A shell such as bash is missing, so this agent cannot"],
    [false, "ripgrep", "ripgrep is missing, so this agent cannot search files"],
    [false, "fd", "fd is missing, so this agent cannot search files"],
  ] as const) {
    test(`waits for ${missing}, and starts within a minute after it is there`, async () => {
      const web = await start(shell, [missing]);
      await until("the reason", () => web.problem().includes(text));
      await web.moveOn(30_000);
      await aMoment();
      expect(web.instances).toEqual([]);
      expect((await web.taskOf(web.sent))?.status).toBe("ready");
      const said = web.logged.filter((line) => line.includes(text));
      expect(said).toHaveLength(1);
      expect(said[0]).toMatch(/Waiting: .*Editor/);

      web.install();
      await web.moveOn(11_000);
      await until("it starts", () => web.instances[0]?.taskIds().length);
      expect(web.problem()).toBe("");
      expect(web.logged.join()).toContain("have all programs");
    });
  }

  test("does not wait for what its role does not need", async () => {
    const web = await start(true, ["ripgrep", "fd"]);
    await until("it starts", () => web.instances[0]?.taskIds().length);
    expect(web.problem()).toBe("");
  });
});
