import type { ResultOption } from "../shared/result-fields.ts";

/** The result fields add their options of `finish`. */
export const helpText = (options: readonly ResultOption[]): string => {
  const usage = options.map((o) => `[--${o.name} ${o.value}]... `).join("");
  const lines = options.map((o) => `\n    --${o.name}: ${o.help}`).join("");
  return `atelier: a workspace in which you and your agents plan, decide, and review

Usage: atelier <command> [options]

Work with the browser and with agents:
  serve [--port <n>] [--public-address <https-url> [--listen-address <ip>]] [--self-dev]
    Without --port, starts on the first free port from 4173 and prints the address.
    --public-address: where a proxy with https makes it available to other machines.
    --listen-address: listens there as well, for a proxy on another machine.
  serve --export <dir> [--allow-extensions] [--initiative <id>]
    Writes a website like export, and stops. It needs no key and no server, so it works in CI.
    --allow-extensions: runs the extensions of the workspace for this export, also new ones.
  listen --agent <id> --initiative <id> [--name <text>] [--role <role>]... [--target workspace|self-dev] [--once]
         [--shared] [--claim-for <minutes>]
    --agent: who listens, such as claude-code. The user can choose this agent for a task.
    --initiative: the agent only gets work of this one.
    --name: what the user sees. Without it, that is the id.
    --role: a role that the agent takes. Without it, the agent takes all roles.
    --shared: other people can send it work too, by choosing it. Without it, only you can.
    Waits for the server while it does not run.
  finish <task-id>... --claim <claim-id> --as done|failed|skipped --summary <text> [--next <text>]
         ${usage}[--about <origin-id>]...
    --next: what the agent that continues should know. Atelier lists the changed files itself.${lines}
    --about: with failed, the origin of earlier work that has to be done again because of
      what you found.
  finish <task-id>... --claim <claim-id> --waits-for <collection>/<id>... [--summary <text>]
  signal finish <signal-id> --summary <text> [--claim <claim-id>] [--verbose]
    Marks everything that is left in a signal as done.
  signal renew <signal-id> --claim <claim-id> [--claim-for <minutes>]
  signal release <signal-id> [--claim <claim-id>]
  result list [<origin-id>]
  result get <origin-id> [--changes [--file <path, page:<slug>, or record:<collection>:<id>>]]

Signing in this machine:
  auth request
    Prints a code, which the user types in the browser, and waits. For a server on this machine.
  auth request-from <address>
    The same for a server elsewhere, such as https://atelier.example.com.
  auth login <address> --public-key=<text>
    Asks for a key that you made in the browser. The browser shows the public key next to it.
  auth whoami
  auth logout
    Ends the key of this workspace, also for all other folders that use it.
  Put options after the action. A key in ATELIER_KEY wins over these logins, with the address of
  the server in ATELIER_ADDRESS and its public key in ATELIER_PUBLIC_KEY.

Finishing a change after a crash:
  recovery activate [--stop] [--wait <minutes>] [--force]
    Turns it on for a workspace that an earlier version used. It refuses while other Atelier
    processes use the workspace, because an earlier version could overwrite a half-saved change.
    --stop: pause new work, wait for built-in agents to finish theirs, and stop these processes.
    --wait: how long to wait for them. Without it, 60 minutes.
    --force: you stopped everything yourself, on a system where Atelier cannot check that.

Built-in agents:
  controller --initiative <id> [--workspace <dir>] [--port <n>]
    Runs the agents of one initiative until you press Ctrl+C. Finds the server of the workspace
    unless you give it a port.
  role list
  role tools [<role>,...|all]
  role set-tools <role>,...|all [--disable <name>,...] [--enable <name>,...]
    Names: skill:<skill>, mcp:<server>, mcp:<server>/<tool>. A * matches anything. --disable applies first.
  agent list
    Lists external agents that listen or have listened.

Initiatives:
  init --title <t> [--id <initiative-id>] [--goal <g>] [--playbook <id>]
  initiative list
  initiative get
  initiative create --title <t> [--id <initiative-id>] [--goal <g>] [--playbook <id>]
  initiative open --id <initiative-id>
  initiative update [--title <t>] [--goal <g>] [--phases p1,p2]
  playbook list

Pages:
  outline [--phase <p>]
  page list [--phase <p>] [--verbose]
  page get <slug> [--no-guidance]
  page upsert --slug <s> --phase <p> --title <t> [--type <page type>] [--order <n>] [--parent <slug>] [--depends-on a,b]
              [--summary <s>] [--body <b>] [--if-revision <rev>] [--verbose]
    Creates a page, or changes the one with this slug. An option that you leave out stays as it is.
  page patch <slug> [--section <heading> [--append] --replace <text> | --find <old> --replace <new> | --json <edits>]
             [--if-revision <rev>] [--verbose]
  page delete <slug>... [--chain] [--basis <json>] [--preview] [--if-revision <revision>]
    Deletes pages for good, with everything that only belongs to them. To keep it, archive the pages instead.
    --chain: also the pages that belong to them, unless something else needs these.
    --basis: where the user decided that, if something goes that they accepted.
    --preview: only lists what would happen, with its revision.
    --if-revision: deletes nothing if something else would happen now.
  page archive [<slug>...] [--keep <slug>]... [--summary <text>] [--reason <slug>=<text>]... [--basis <json>]
               [--verbose]
    Moves these pages into a new iteration, or everything that is settled. Pages that the Playbook
    groups go together, and a page that something else still needs stays, with a copy in the iteration.
    --keep: a settled page that stays, together with the pages that belong to it.
    --reason: why a page is archived although something is missing. Without one that is needed, the
    command says what is missing and changes nothing.
    --basis: where the user decided that, such as {"kind":"quote","quote":"<their words>"}.
  page unarchive <slug>... [--basis <json>]
    Brings archived pages back into their phases, together with the pages that belong to them. The plan
    stays in the iteration. It asks for --basis if they were archived with a reason.
  page scaffold [--phase <p>] [--verbose]
    Creates the pages that the templates of the Playbook suggest.

Pages and records:
  artifact get <id>
    A page or a record with what it builds on, what builds on it, and its comments. The id is page:<slug> or
    record:<collection>:<id>.
  drift [--all] [--without-server]
    --without-server: reads the files itself, for a copy of a workspace that no server serves.
  reconcile [--id id1,id2] [--verbose]
  validate [--strict]
  search <query> [--scope all|docs|workspace] [--path <prefix>] [--phase <p>] [--page <slug>] [--tree <slug>]
         [--collection <name>] [--kind <csv>] [--limit <n>]
  operation list
  operation describe <name>
  operation run <name> --json <path-or-json>

Iterations and export:
  iteration list [--verbose]
  iteration unarchive <id> [--basis <json>]
    Brings all pages of an iteration back.
  export --out <dir>
    Writes a website that shows the initiative and cannot change it. The server has to run.

Playbooks and extensions:
  <id> --help
    Each Playbook and extension has a command with its records, page templates, phases, and operations.

Output:
  Commands print short text, with the ids and revisions that the next command needs.
  --format json       Print JSON instead, for a script. listen, record get, operation describe, and
                      --help of an operation print JSON without it.
  --no-limit          Print a list completely. Without it, a list over 350 lines or 10 KB says how many
                      entries there are and how to get the rest.
  --from <n>          Start a list at this entry.
  --agent <name>      Say which agent runs the command, so that people see it next to the name of
                      the key. Atelier cannot check it.
  --verbose           Print what is listed or saved completely.

Options:
  --workspace <dir>   The folder of the workspace. Without it, .atelier
  --initiative <id>   Read or change this initiative instead of the open one
  --task <task-id>    Say which task of yours this belongs to, if the command sends more work.
                      Repeat it for several. Without it, the tasks in ATELIER_TASK
  --skill             Print the instructions for agents, including extensions with --workspace
  --version, -V       Print version and exit
  --help, -h          Show this help
`;
};
