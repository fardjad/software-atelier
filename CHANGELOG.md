# Changelog

## 0.7.0

Version 0.7.0 brings full support for Windows 11, and corrects mistakes that the work on it found on every system. Workspaces need no upgrade.

- **Atelier fully supports Windows 11**, with the same commands and built-in agents as on Linux and macOS. [Install it on Windows](docs/user/reference/cli.md#windows).
- **Warning: the command from npm now loads the `bunfig.toml` of the folder where you start it**, on all systems. This file can run code with your rights, also in the controller, which has your key for the models. Use the standalone program for projects that you do not trust. `.env` files are still ignored. Before, the command turned this off, but could not start on Windows. [More about this](docs/user/reference/cli.md#projects-that-you-do-not-trust).
- **Tasks wait if a program is missing that their role needs**, on all systems. A role without shell commands needs ripgrep and fd, and a role with them needs a shell, which is Git Bash on Windows. **Agents** and the terminal of the controller say what is missing. Before, such an agent started and its searches failed. [Install what agents need](docs/user/how-to/run-agents.md#install-what-agents-need).
- **Shortcuts show the keys of your system**, such as `Ctrl+K` on Windows and Linux. Before, they always showed those of a Mac.
- **A controller starts by itself after a crash or a restart of the computer.** For up to a minute, it waits until it is clear that the earlier one does not come back. Before, it ended with the message that a controller already runs.
- **Esc closes the search also after a click on an empty spot in it.**
- **No text field loses letters while you type fast.** Before, about one in 50 went missing, and the cursor could jump, for example with dictation or a text expander.
- **Atelier shows what an agent changed also if you open the project through a link**, such as a folder below `/tmp` on macOS. Before, the list of changes was missing.
- **Commands work with a server that was started through a link.** If the workspace had an extension, they said that the server runs older code, and did nothing.
- **On macOS, a controller waits while the server is away**, and `atelier recovery activate` finds programs with a space in their path. Before, the controller ended.

## 0.6.0

Version 0.6.0 connects each problem with the impact of its solution, lets you archive chains and bring them back, and shows whether your tests are healthy. Every workspace has to be upgraded once.

The data of Core (version 11) and of the embedded Playbook (version 8) changed, so every workspace has to be upgraded once. Stop everything that uses it, start `atelier serve`, and give the printed prompt to your coding agent. See [Upgrade a workspace](docs/user/how-to/upgrade-a-workspace.md#look-at-your-impact-pages-after-an-upgrade-from-050).

- **Impact is a page next to its problem.** The new phase Impact has pages with measures, and each measure has a goal and its results. The screen Atelier Impact, the assessment, and the measures of a plan are gone. A chain is finished when its steps are done and its goals are met, or when somebody said that it needs no impact page. [Measure whether your work helped](docs/user/how-to/measure-impact.md).
- **Write prompts that measure.** A measure can say how an agent finds its result. Agents run the prompts after the last step, and whenever you press **Update**. They save each result with its evidence, and earlier results stay.
- **Archive and unarchive instead of closing an iteration.** You can archive chains that are not finished if you say why, and bring a chain, a page, or a whole iteration back. The plan stays in the iteration, and the pages link to it. [Archive, bring back, or delete pages](docs/user/how-to/archive-and-delete.md).
- **Deleting a page also deletes what only belongs to it**, such as its decisions and questions. What something else still points to is marked as removed. Atelier shows the list first.
- **Commands and routes:**
  - `atelier iteration close` is now `atelier page archive`. Name pages instead of `--add`, and use `--reason` for what is not finished. New are `atelier page unarchive` and `atelier iteration unarchive`.
  - `atelier impact get` and the address `/impact` are gone. Use `atelier hyperagentic record list measures`.
  - `atelier hyperagentic update-impact` and `record-result` are new.
  - `atelier page delete` takes several pages, and has `--preview`, `--chain`, `--basis`, and `--if-revision`.
- **For Playbooks:** `onCloseIteration` is now `onArchive`, next to `checkRecordSave`. `onUnarchive`, `onDeletePages`, and `archive.groups` are new. `impactView`, `impactBadge`, and `highLeveragePhases` are gone, so a Playbook brings two screens instead of three. Read [Extend Atelier](docs/user/how-to/extend-atelier.md).
- **The web app is now called the server, and what you see in the browser is the UI.** Stop Atelier, its controllers, and its listeners before you update, because an older version that still runs does not notice the new one. Then change what uses an old name:
  - `atelier drift --without-web-app` is now `atelier drift --without-server`.
  - `GET /api/web-app` is now `GET /api/server`.
  - `.local/web-app.json` in the workspace is now `.local/server.json`. You can delete the old file and `.local/web-app.lock`.
- **See whether your tests are healthy.** The new view **Tests** of the embedded Playbook shows all tests of your project as a test pyramid: what each layer costs, where its time goes, why its tests are not lower, and what nothing tests. A button has an agent import the tests, or bring them up to date. From there you get to each test and its code. [How to fill and read it](docs/user/how-to/check-the-health-of-your-tests.md).
- **Changes appear in place.** When an agent or somebody else saves something, only the changed paragraphs, rows, and badges are replaced, and they light up for a moment. Diagrams do not flash, the text that you read does not move, and a tab loads only what is different. New code of an extension or of the UI takes over without loading the page again. [What the browser does with a change](docs/user/explanation/architecture.md#what-the-browser-does-with-a-change).
- **Every heading has a link**, on pages and in the documentation. Point at the heading to see it. Its address ends with the words of the heading, as on GitHub. Old links that end with `-h-` and a number open the page, but not the heading.
- **Links lead exactly to what they name**, also below diagrams and from the search. A new page starts at the top, and **Back** leads to where you were.
- **The bar about agents and waiting work is at the bottom**, so that it no longer pushes the page down.
- **For extensions:** `scrollToAnchor` in `software-atelier/client` scrolls to an element. With `data-atelier-quiet`, nothing in an element lights up.
- **For library callers:** the event `hmr-reload` is now `client-changed`, with the versions of the code, the styles, and the extensions in `clientVersion`.
- **A plan step is only done if each of its checks has a result.** `atelier finish --as done` names the checks that have none, and saves nothing. Before, they silently counted as not run. Report one that you could not run as `not-run`, with the reason.
- **Extensions can read files of the project** with `readProjectFile` in `registerRoutes`. It gives out no hidden files and no secrets.
- **Fixed: links in an exported website** led to the overview if they came from the Playbook, such as those of a chain. They now open what they name.
- **Fixed: `page patch --section` damaged pages with code blocks.** A line such as `# install` in a code block ended the section, so a part of it stayed behind. Empty lines in code blocks are kept as well.
- **Fixed: "Restart now" was ignored** for an agent that already had a task but was still starting. It now stops the task and starts again.
- **Fixed: an iteration could keep the build report of an earlier plan.** It now keeps one only if it is about its own steps.
- **The fields of the page editor have names**, so a screen reader can say what each one is.
- **Saving waits less** when several parts of Atelier save at the same time. Whoever waits goes on as soon as the one before is done.

## 0.5.0

Version 0.5.0 adds a login. Everybody who uses a workspace signs in, commands and agents get keys of their own, and you can invite other people and reach Atelier from other machines. Every workspace has to be upgraded once.

### Upgrade your workspace

The data of Core (version 10) and of the embedded Playbook (version 7) changed. Stop everything that uses the workspace, start `atelier serve`, and give the printed prompt to your coding agent. See [Upgrade a workspace](docs/user/how-to/upgrade-a-workspace.md).

- **Roles have the id of their Playbook in front.** `editor` is now `hyperagentic.editor`, and a role of an extension starts with the id of the extension. Two extensions can now have a role with the same short name. The assistant stays `assistant`. Use the new ids with `listen --role`, `role tools`, and `role set-tools`, and start your own agents with a new prompt from the page Agents if they list roles. Your own models and the keys of single roles move by themselves.
- **For extensions:** keep the short `id` in `roles`. Atelier puts the id of the extension in front. What Atelier gives to an extension, such as `roleId` for a key, has the whole id.
- **For extensions with code for the browser:** each `client.tsx` is now built on its own, into `extensions.js` and no longer into `client.js`, also by `buildClient` and in an export. It cannot use `await` at the top level of a file any more. `react-dom` is shared with Atelier, as `react` already was.
- **For extensions:** an import works only if its path is written as plain text or leads to a file in the folder of the extension. Macros of Bun are refused, and a missing package is no longer downloaded.
- **For extensions:** a route and an operation can say what somebody needs for them, with `needs` and `permission`, and which collections they save as part of their own work, with `saves`. Read [Say what a route needs](docs/user/how-to/extend-atelier.md#say-what-a-route-needs).
- **For Playbooks:** `checkRecordSave` and `checkRecordDelete` get `mayDecide`, which says whether somebody may accept and answer. `checkRecordSave` also gets `saidByDecider`, for words that a record links to.
- **For library callers:** `createAtelierApp` and `mountContributorRoutes` are gone. Use `createAtelierAppWithExtensions` or `startAtelierServer`.
- **For library callers:** `createAtelierAppWithExtensions` needs `address`, the address that people open in their browser.
- **For library callers:** `clientModules` of `discoverWorkspaceExtensions` is gone. Use `clientModule` of its `entries`. The options `standaloneExtensions` and `extensionFailures` of the web app are gone. Atelier finds both itself.

### Login

- **Everybody signs in.** `atelier serve` prints a link that works once and makes you the admin of the workspace on this machine. Your browser stays signed in. No option turns the login off. Read [How signing in works](docs/user/explanation/signing-in.md), and after an update [Sign in after an upgrade from 0.4.0](docs/user/how-to/upgrade-a-workspace.md#sign-in-after-an-upgrade-from-040).
- **Commands, listeners, and controllers need a key.** `atelier auth request` prints a code, which you type at `/allow` in the browser. The controller asks for one of its own in the same way. In each workspace, and so in each Git worktree, this happens once.
- **You can invite other people**, and choose what each person, key, and role may do, and in which initiatives. See [Manage keys and people](docs/user/how-to/manage-keys-and-people.md).
- **Tasks, comments, and decisions show who did what**, and each agent belongs to the person whose key it uses. Others can send it work only if it is shared.
- **Built-in agents have permissions.** The shell of a role is blocked if the key of your command line may do more than the role. See [What a role may do](docs/user/reference/built-in-agents.md#what-a-role-may-do).
- **For library callers:** `startAtelierServer` and `createAtelierAppWithExtensions` return `signInLinks`. They keep keys and people in the account of the user who runs them.

### Security

- **A command sends nothing to a web app that cannot prove that it is yours.** Before, it trusted whatever answered at the saved address.
- **An extension runs only after you allowed it.** After the upgrade, open the browser and choose **Allow** for each extension of your workspace. Atelier asks again when the code of an extension, a file that it imports, or one of its packages changes. This also replaces the question for an extension that supplies a model key. See [Allow an extension](docs/user/how-to/extend-atelier.md#allow-an-extension).
- **Commands no longer run the code of extensions.** Only the web app does, and the controller for an extension that supplies a model key. Before, a command that found no web app, `init`, and `recovery activate` ran the extensions of the workspace that they were called for.
- **You trust a project in the browser only.** The controller no longer asks in its terminal, where an agent could answer. Atelier asks once more for each project after the upgrade, because it now saves your answer for the workspace and not for the folder. You can delete `~/.config/atelier/trusted-projects.json`.
- **Agents cannot edit the files of the workspace with their file tools**, except in `extensions/`. They use the tools of Atelier for pages and records.
- **`PI_CODING_AGENT_DIR` only counts if you start the controller in a terminal**, and `ATELIER_MODEL_KEY` only on a machine without a password store. Before, a locked password store was enough.
- **The rules for sandboxed agents are narrower.** If you let `atelier` through the sandbox of your agent, replace your rule with the ones in [Let `atelier` through a sandbox](docs/user/how-to/run-agents.md#let-atelier-through-a-sandbox). The agent now asks before `serve`, `controller`, `export`, and `auth request-from`, and may not run `recovery`, `auth login`, or `auth logout`. Remove rules for `bun run atelier` and `bunx software-atelier`.

### Other changes

- **For extensions:** `mayDo` in `software-atelier` says whether somebody may do something. Use it instead of `isStaticReadOnlyMode` to decide whether to show a button.
- **For extensions:** an extension can add permissions of its own, with `access`. Read [Add a permission of your own](docs/user/how-to/extend-atelier.md#add-a-permission-of-your-own).
- **For extensions:** an extension can sign people in with the accounts that they have elsewhere (SSO), with `auth`. Read [Sign people in with SSO](docs/user/how-to/extend-atelier.md#sign-people-in-with-sso-serverts).
- **For extensions:** `saveChosenAgent` of a task origin says that somebody chose another agent for its task, and `settledBy` of an awaited record says who replied. Read [Say in the inbox what a task needs](docs/user/how-to/extend-atelier.md#say-in-the-inbox-what-a-task-needs).
- **For extensions:** a collection can say what somebody did with `whatHappened`, and the browser code can show names with `SavedBy` and `subjectOf`.
- `serve --export <dir>` writes the website of an initiative without a web app or a key, for CI. Replace a script that starts `serve` in the background for `atelier export` with it. See [Publish with GitHub Pages](docs/user/how-to/export-static-site.md#publish-with-github-pages).
- `drift --without-web-app` lists the drift of a copy of a workspace.
- `serve --public-address` and `--listen-address` make Atelier available to other machines through a proxy with `https`. See [Reach Atelier from other machines](docs/user/how-to/reach-atelier-from-other-machines.md).
- An exported website no longer says who sent a task and whose agent did it.
- `--agent` works with every command, and says which agent runs it.
- A grilling goes on with the agent that you choose for one of its rounds.
- An answer keeps the question and the names of the chosen options as they were when somebody answered. Renaming an option later does not change what a decision quotes.
- An exported website no longer shows buttons in the sidebar that change something, or fields to answer a question.
- `serve` also listens on `[::1]`, so `localhost` works in programs that try this address first. A port that another program has on one of the two addresses counts as taken.
- Commands answer faster, and so does the browser after an edit of an extension: the web app looks at its own files less often, and builds only what changed.
- A built-in agent starts a little sooner, because it does not wait for the colors of the terminal. Its commands end at once when its controller is killed.
- On a slow or busy machine, nothing waits forever to save any more: whoever asks first is first, and the controller no longer repeats that its agents run while that is still being saved.
- `atelier listen` no longer ends with an error if its initiative is created at the moment when it looks for it.
- The standalone program finds every package that an extension imports. Before, it missed those whose `package.json` names another file than `index.js`.

## 0.4.0

Version 0.4.0 makes commands, the listener, and `export` work through the web app, and divides the code of Core and the embedded Playbook by layer and area.

### Upgrade your workspace

The data of Core (version 8) and of the embedded Playbook (version 6) changed. Stop everything that uses the workspace, start `atelier serve`, and give the printed prompt to your coding agent. See [Upgrade a workspace](docs/user/how-to/upgrade-a-workspace.md).

### Commands need the web app

- **Commands work through the web app.** Start `atelier serve` before you run them, also in scripts and CI. Without it, a command changes nothing and says how to start it. `serve`, `init` before there is a workspace, `recovery activate`, `--version`, `--skill` without `--workspace`, and `--help` of Atelier's own commands work without it. `recovery activate` stops an earlier web app with `--stop`.
- **The listener waits for the web app.** `atelier listen` claims through it, and waits while there is none or it runs other code. A listener that is older than the web app ends and says to start it again. It no longer restarts itself after an extension changed.
- **`export` needs the web app too.** It gets the website from it and writes `--out` itself. In CI, start a web app first, as [Export a static site](docs/user/how-to/export-static-site.md#publish-with-github-pages) shows.
- **A command stops instead of using old rules.** If the web app runs other code, for example after an update or a change of `server.ts` of an extension or of something that it imports, the command says what to restart.
- **Sandboxed agents need a rule** that lets `atelier` connect. See [Let `atelier` through a sandbox](docs/user/how-to/run-agents.md#let-atelier-through-a-sandbox).
- **Operations of extensions run in the web app**, with its folder, environment, and terminal.
- **One web app per workspace.** Without `--port`, `serve` takes the next free port and says which.

### Extensions, Playbooks, and library callers

These changes break existing code. The upgrade prompt says how to move it.

- `AtelierService` is removed. Server routes get `atelier`, and library callers create an `Atelier` with `createAtelier(repo, events, options)`. Import `Atelier` and `InitiativeSnapshot` from `software-atelier/application`, and `recordAnchor` from `software-atelier/model`.
- Task sources are now task origins, with series and result fields in place of executions and checks.
- A Playbook says with `awaitedRecords` which records tasks can wait for, in place of `QuestionSupport`.
- Measures and assessments are records of the Playbook. `atelier impact save` is removed.

### Other changes

- Diagrams show at their natural size, so that zooming out works.
- `page upsert --depends-on ""` clears the dependencies of a page.
- `reconcile` refuses an empty `--id`, and leaves grillings to their next round.
- Skills and tools that built-in agents find are saved in order, so that an older list cannot replace a newer one.
- The words in the browser, the handling of iterations, and the checks of a plan were corrected.
- The npm package is smaller, because it no longer has the source map of the browser app.

## 0.3.0

Version 0.3.0 introduces unified naming across the CLI, web app, API routes, and workspace files, replaces automatic code-based workspace upgrades with an upgrade gate for coding agents, and adds chains, grilling, and crash recovery.

### New names and commands

- **Unified naming across Atelier:**
  - **Initiatives:** Initiatives use human-readable ids (for example `payment-api`) stored in `.atelier/initiatives/<id>/initiative.json`. Browser URLs and API routes name the initiative (`/initiatives/<id>/...` and `/api/initiatives/<id>/...`).
  - **Pages and iterations:** Pages use `pageType`, `pageStates`, `drifted` / up-to-date status, `reconcile`, and `iteration` (`/initiatives/<id>/iterations/...`). Phase cover pages use `cover`, and phase rules use `completion criterion`.
  - **Atelier Impact and decisions:** Measures use `measure` and `name`, Atelier Impact has an `outcome`, sources use `source`, and decisions use `decision` with `replaced` status and `one-way` reversal cost.
  - **Roles:** Work steps and built-in agents use roles (`assistant`, `architect`, `engineer`, `implementer`, `editor`, `researcher`, `reviewer`). `engineer` handles hard implementation steps, `researcher` handles exploration, and any connected agent or role can be chosen for any task.
  - **Signals and tasks:** Signals contain `tasks` (`ready`, `claimed`, `running`, `waiting`, `done`, `failed`, `closed`) with `claim` (`--claim-for`), `thread`, `queue` / `send`, and `source`.
  - **Embedded Playbook and placeholders:** The embedded Playbook id is `hyperagentic`. Placeholders in pages include the Playbook or extension id (`[[<id>:<kind>:<name>]]`, such as `[[hyperagentic:block:phase-questions]]` and `[[hyperagentic:block:source-list]]`). Playbooks provide their own `initiativeHome`, `phaseCover`, and `impactView` screens.
- **New CLI commands:**
  - `page list`, `page get`, `page upsert`, `page patch`, `page delete`, `page scaffold`
  - `initiative list`, `initiative create`, `initiative open`, `initiative update`, `initiative get`
  - `artifact get <id>`
  - `signal finish`, `signal renew`, `signal release`, `result list`, `result get`
  - `iteration close`, `iteration list`, `impact get`, `impact save`, `playbook list`, `export`
  - `role list`, `role tools`, `role set-tools`, `agent list`
  - `recovery activate`
  - Playbook and extension commands under `<playbook>` (for example `atelier hyperagentic record <list|get|upsert|delete> <collection>`, `atelier hyperagentic template list`, `atelier hyperagentic <operation>`)
- **Text output by default:** CLI commands now print concise text with ids and revisions by default. Pass `--format json` when scripts need JSON (except `listen`, `<id> record get`, and `operation describe` / `--help`, which still print JSON).

### Upgrade gate

- **Version check on startup:** When Atelier starts, it compares the data versions of Core and the Playbooks against `.atelier/`. If the workspace was saved by an older version (such as 0.2.0), Atelier stops before changing anything and prints a prompt with the upgrade instructions for your coding agent (and shows it in the browser if open).
- **Agent-driven upgrades:** Code-based upgrade code and its CLI command are removed. Your coding agent updates `.atelier/` and `.atelier/.local/` using the printed prompt.
- **Keys and external agents:** Because initiative ids change when upgrading from 0.2.0, re-enter model API keys and MCP server logins under **Agents > Connections**, and reconnect external agents using the prompt under **Agents** (or `--initiative <new-id>`).
- **Upgrade instructions:** See [`docs/user/how-to/upgrade-a-workspace.md`](docs/user/how-to/upgrade-a-workspace.md) for the step-by-step guide (and [`docs/user/how-to/extend-atelier.md#upgrades-of-the-data-of-a-playbook`](docs/user/how-to/extend-atelier.md#upgrades-of-the-data-of-a-playbook) for Playbook authors).

### Other changes since 0.2.0

- **Chains:** Problems, discussions, models, plans, and steps are grouped into chains, shown in the sidebar and on pages, listed with `atelier hyperagentic list-chains`, and archived together with `iteration close`.
- **Grilling:** Review pages in rounds (`start-grilling`, `save-grilling-round`, `continue-grilling`, `stop-grilling`) until a fresh agent finds nothing that matters.
- **Crash recovery:** Multi-file saves are journaled so interrupted writes can be finished; turn it on per machine with `atelier recovery activate --stop`.
- **Built-in agents and reviews:** Per-role `maxContextTokens`, `contextGroup`, bounded warm context reuse, default `medium` thinking for built-in roles, shorter CLI and tool output limits, and sending review findings back to earlier plan steps up to a limit.
- **Decision incorporation:** Track which pages an applied decision reached and correct pages that still have an earlier version.
- **External agents and listeners:** Name and configure connected agents, and keep `listen` waiting cleanly across Git branch switches.
