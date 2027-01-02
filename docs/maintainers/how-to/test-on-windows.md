# Test on Windows

The commands are the same as on Linux. Atelier supports Windows 11, so use that. CI runs them for every push to `main` and every pull request, on a Windows Server on x64 and on Windows 11 on ARM64. Use this page to run them on a machine of your own, and to check what no test can see, such as the password store and a restart.

## Install the tools

| Tool                                                                                                                 | Needed for                                                                         |
| -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| [Bun](https://bun.sh/), in the version that `package.json` asks for                                                  | Everything                                                                         |
| [Git for Windows](https://gitforwindows.org/)                                                                        | The clone, and Git Bash for the commands of agents in `bun run test:real`          |
| [ripgrep](https://github.com/BurntSushi/ripgrep) and [fd](https://github.com/sharkdp/fd), in a folder in your `Path` | The searches of agents in `bun run test:real`                                      |
| [Google Chrome](https://www.google.com/chrome/)                                                                      | `bun run test:real` and `bun run check:binary`, which open the UI without a window |
| [Visual C++ runtime](https://learn.microsoft.com/cpp/windows/latest-supported-vc-redist)                             | Only `bun run check`, because Biome needs it. You can run that on another system   |

Another browser that is made from Chromium works too, such as Edge. Put the path of its program into `BUN_CHROME_PATH`. This is the same on every system.

## Run all tests

Clone the repository with the default settings of Git, and run this in its folder:

```powershell
bun install --frozen-lockfile
bun run typecheck
bun run test
bun run test:real
bun run check:binary
```

Each test that is skipped on Windows says why.

## Run them from another machine

If Windows runs in a virtual machine or elsewhere, such as for a coding agent on your own computer, it needs an SSH server. All commands above work over SSH.

1. Under **Settings > System > Optional features**, add **OpenSSH Server**. Then let it start with Windows, in PowerShell as administrator:

   ```powershell
   Set-Service sshd -StartupType Automatic
   Start-Service sshd
   ```

2. Add your public key as a line to `C:\ProgramData\ssh\administrators_authorized_keys` if your user is an administrator. Otherwise, add it to `.ssh\authorized_keys` in the folder of the user.
3. The server ignores the file for administrators if others can open it. So limit who can:

   ```powershell
   icacls C:\ProgramData\ssh\administrators_authorized_keys /inheritance:r /grant '*S-1-5-32-544:F' /grant '*S-1-5-18:F'
   ```

4. If you cannot connect, look whether the firewall of Windows allows port 22 in your kind of network. Only open it in a network that you trust.

After you install a tool, connect again. If its command is still not found, run `Restart-Service sshd` as administrator, because the server keeps the `Path` that it started with.

## Try it on the desktop

The password store of Windows does not open over SSH, so do this in the session of the desktop. Use a project in a folder with a space in its name. An agent needs a model, which costs money, so first set a limit under **Agents > Costs**.

1. Make the package with `npm pack`, and install it with `bun add -g <path of the .tgz file>`.
2. Start `atelier serve` and `atelier controller --initiative <id>` in two terminals, and sign in.
3. Let an agent finish a task that runs commands, changes files, and starts a server in the background.
4. End the work of an agent in each of these ways. Look in the Task Manager afterwards: no process of the agent is left.
   - Stop its task in the browser.
   - Close the terminal window of the controller.
   - Restart Windows.
5. Press Ctrl+C in the terminal of the server while an agent works, and start the server again. The agent pauses, and then continues.
6. After the restart of Windows, start the server and the controller again. Neither asks you to sign in, and the agent takes its task up again.
7. Copy the workspace to Linux or macOS, start Atelier with it, and run `atelier validate` there. It finds nothing new.

### Control the desktop over SSH

An agent, or you on another machine, can do these steps with [Cua Driver](https://github.com/trycua/cua). It runs in the session of the desktop and takes commands over SSH, such as `cua-driver call list_windows`. It lists windows, takes screenshots, clicks, and types.

- It can control everything that the user can, so only install it on a machine for tests.
- In Chrome and Edge, clicks work in the background. Typing needs `"delivery_mode": "foreground"`.

## If Windows locks you out

After ten failed sign-ins in ten minutes, Windows locks the user for ten minutes, also for SSH. Chrome can cause this: at the first start with a new profile, it tries to sign in with an empty password. So open a browser in a test with `openChrome` from `test/support/chrome.ts`, whose profile prevents this.

To unlock the user earlier, run `net user <name> /active:yes` as administrator.
