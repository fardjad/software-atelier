# Extend Atelier

Atelier supports two equal-privilege extension paths built on the same `PlaybookBundle` and client registry contracts used by the Embedded Hyperagentic Playbook:

1. Project-local extensions under `.atelier/extensions/<id>/`
2. Packaged npm Playbooks or Extensions depending on `software-atelier`

## Unified project-local layout

Templates always belong to a Playbook or Extension. Standalone `.atelier/templates/` and `.atelier/playbooks/` folders are not used.

```text
.atelier/extensions/<id>/
├── playbook.yaml        # Optional: defines a new Playbook or extends an existing playbookId
├── templates/*.yaml     # Optional: split template definitions owned by this Playbook or Extension
├── server.ts            # Optional: operations, and scoped Hono routes below the one of the initiative
└── client.tsx           # Optional: UI blocks, placeholders, sidebar views, and top-level views
```

## One id for everything

Each extension has one id. It is the one of its Playbook, the `id` that `server.ts` exports, or else the name of its folder. The same id is used in its command, its routes, its placeholders in pages, the tools of agents, and messages:

| What the extension brings                            | Its command                                                 | Its routes, below `/api/initiatives/<initiative>/` |
| ---------------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------- |
| A Playbook of its own                                | `atelier <id>`                                              | `playbooks/<id>/`                                  |
| Something for another Playbook (`extendsPlaybookId`) | `atelier <id>`, in every initiative that uses that Playbook | `extensions/<id>/`                                 |
| Neither of them, such as only operations or routes   | `atelier <id>`, in every initiative                         | `extensions/<id>/`                                 |

The id has lowercase letters, digits, and hyphens. It cannot be `core`, `atelier`, or the name of a command of Atelier, such as `page`, or belong to another Playbook or extension. Otherwise, Atelier does not load the extension and says why.

You do not write any code for this. Core creates the command and these routes from what you register:

| Route                                                   | What it does                                 |
| ------------------------------------------------------- | -------------------------------------------- |
| `records/<collection>`, `records/<collection>/<record>` | Read and change its records                  |
| `operations`, `operations/<name>`                       | List its operations, and run one with `POST` |
| `templates`, `phases`                                   | List its page templates and its phases       |

`atelier <id> --help` shows the same for the command.

Results name the Playbook or the extension as well. Roles, page templates, pages, operations, collections, and the tasks of signals have a field `playbook` with its id, unless they are from Core. Each problem that `atelier validate --format json` finds says in `foundBy` whose rule it was. You do not set these fields.

## Routes of your own (`server.ts`)

Core never passes its Hono app or the paths of files in the workspace to an extension. It creates a router for each one and mounts it at the address in the table above, so a route always belongs to one initiative.

`registerRoutes` gets `{ router, id, basePath, service, events }`. `service` reads and changes the initiative in the address:

```ts
import type { PlaybookServerContext } from "software-atelier";

export function registerRoutes({
  router,
  id,
  service,
}: PlaybookServerContext): void {
  router.get("/summary", async (c) => {
    const snap = await service.getSnapshot();
    return c.json({
      extension: id,
      title: snap.initiative.title,
      pages: snap.pages.length,
    });
  });
}
```

If the folder is called `reviews`, the address is `/api/initiatives/<initiative>/extensions/reviews/summary`. A route cannot start with `records`, `operations`, `templates`, or `phases`, because Core has these.

## Operations (`server.ts`)

An operation lets an agent do a complete piece of work with one command, instead of assembling it from small ones. Export a list named `operations` from `server.ts`:

```ts
import type { Operation } from "software-atelier/model";

const markReviewed: Operation = {
  name: "mark-reviewed",
  description: "Adds a review note to a page.",
  input: {
    type: "object",
    properties: {
      slug: { type: "string" },
      revision: { type: "string", description: "The revision you read" },
      reviewer: { type: "string" },
    },
    required: ["slug", "revision", "reviewer"],
  },
  output: {
    type: "object",
    properties: { saved: { type: "array" } },
  },
  run: async (raw, { applyChangeSet }) => {
    const { slug, revision, reviewer } = raw as Record<string, string>;
    if (!slug || !revision || !reviewer) {
      throw new Error("Pass slug, revision, and reviewer.");
    }
    const { conflicts, saved } = await applyChangeSet({
      pages: [
        {
          slug,
          revision,
          patches: [{ section: "Review", body: `Reviewed by ${reviewer}.` }],
        },
      ],
    });
    return {
      checked: [`page:${slug} has the revision you read`],
      conflicts,
      ...(conflicts.length === 0 ? { data: { saved } } : {}),
    };
  },
};

export const operations = [markReviewed];
```

If the id of the extension is `reviews`, agents find it with `atelier reviews --help` and run it with `atelier reviews mark-reviewed --json '{"slug": "...", ...}'`.

- Built-in agents get each operation as a tool, such as `reviews_mark_reviewed`.
- `input` and `output` are JSON Schema. Atelier shows them to agents but does not check them, so validate the input in `run`.
- Return problems the agent can solve as `conflicts`, and save nothing in that case. Throw an error for invalid input.
- `applyChangeSet` checks every edit before it saves the first one. Use one call for everything that belongs together.
- A name can be used only once across Core, Playbooks, and extensions. It cannot be `record`, `template`, or `phase`, because the command has these already.

A packaged Playbook lists its operations in `PlaybookBundle.operations`.

## Keys for models (`server.ts`)

An extension can supply the key with which the built-in agents reach the models, for example with the login of your company. Export `modelKeys` from `server.ts`:

```ts
import type { ModelKeySupplier } from "software-atelier/model";

export const modelKeys: ModelKeySupplier = {
  async getKey({ initiativeId, roleId, rejected, signal }) {
    const response = await fetch("https://keys.example.com/new", { signal });
    const { key, expiresAt } = await response.json();
    return { key, expiresAt };
  },
};
```

`roleId` is empty when Atelier checks the shared access. `rejected` is true if the service refused the previous key. Atelier uses a key until it is rejected or about to expire. `expiresAt` is an ISO date and can be missing.

The controller only calls `getKey` after you chose the extension under **Agents > Connections** and allowed it. If a file in the folder of the extension changes, you have to allow it again. This covers `getKey` only: the web app still loads `server.ts` when it starts, like that of every extension, so do not log in at the top level of the file. Atelier does not show the text of errors from `getKey`, because it could contain a login.

## Upgrades of the data of a Playbook

If a new version of your Playbook needs existing data in another form, for example because you renamed a field of a record, raise `dataVersion` and say what has to change. Atelier then stops workspaces with older data and prints your instructions for the coding agent of the user. This works in the `manifest` of a `PlaybookBundle` and in `playbook.yaml`:

```yaml
id: rfc
name: RFC
dataVersion: 2
upgrades:
  - to: 2
    git: |
      - In `initiatives/<id>/records/rfcs/`, rename the field `owner` to `author` in every file.
    local: |
      - In `.local/agents/personal.json`, under the local name of the initiative, rename `writer` to `author`.
earlierIds:
  - old-rfc
```

- Without `dataVersion`, the version is 1. Only raise it if existing data has to change.
- `to` is the version that the data has afterwards. Keep the entries of earlier versions, because a workspace can be several versions behind. The user gets all of them in their order.
- `git` is about files in Git, and `local` about files in `.atelier/.local/`, which every machine has for itself. Use what applies. Paths start at the workspace folder.
- Write for an agent that knows nothing else. Say what to do if the new form is there already.
- `earlierIds` lists ids that the Playbook had before, so that initiatives with an old id still get the instructions. Your instructions have to say that `playbookId` changes.

## Signals of your own

If your code sends signals with an `action` that Core does not have, list it in `signalActions` of the `PlaybookBundle`. Results then say that the action is yours. An action in `signalAction` of a page template is known already. Set a role for it in `roles.auto`, or the assistant gets the work.

## The screens of a Playbook

A Playbook has to bring three screens. Core has none of its own, because every Playbook works in its own way. Core provides what is around them, such as the header, the sidebar, and the addresses.

| Screen                        | Name in `views`  |
| ----------------------------- | ---------------- |
| The overview of an initiative | `initiativeHome` |
| The cover of a phase          | `phaseCover`     |
| Atelier Impact                | `impactView`     |

If one is missing, Atelier says which one instead of showing it, and the rest of the browser still works. In TypeScript, the type `PlaybookClient` makes sure that you have all three. An extension that adds something to an existing Playbook does not need them.

This is a whole Playbook, in the folder `.atelier/extensions/meeting-notes/`. The first file is `playbook.yaml`:

```yaml
id: meeting-notes
name: Meeting notes
description: Prepare a meeting, and follow up on it.
version: 1.0.0
phases:
  - id: prepare
    label: Prepare
    shortLabel: Prepare
    description: What the meeting is about.
    order: 1
    defaultEnabled: true
    cover:
      goal: Everybody knows what has to be decided.
      instructions: Write one page for each topic.
      outcomes: []
    completionCriteria: []
  - id: follow-up
    label: Follow up
    shortLabel: Follow up
    description: What came of it.
    order: 2
    defaultEnabled: true
    cover:
      goal: Everybody knows what they have to do.
      instructions: Write down who does what.
      outcomes: []
    completionCriteria: []
templates:
  - id: topic
    label: Topic
    description: One topic of the meeting.
    defaultPhase: prepare
    defaultSlug: topic
    defaultOrder: 1
    defaultTitle: Topic
    defaultSummary: What we want to decide.
    guidance: Say what is known, and what is open.
    initialBody: "## What we have to decide"
    autoScaffold: true
    blocks: [markdown-sections]
    actions: []
    capabilities:
      editableMarkdown: true
      sectionComments: true
```

The second one is `client.tsx`, with the three screens:

```tsx
import {
  isStaticReadOnlyMode,
  MeasureList,
  type PlaybookClient,
} from "software-atelier/client";

const client: PlaybookClient = {
  views: {
    // The overview of an initiative.
    initiativeHome: ({ snapshot, onOpenPhase }) => (
      <div className="mx-auto max-w-4xl space-y-3">
        <h1 className="text-xl font-bold">{snapshot.initiative.title}</h1>
        {snapshot.playbook.phases.map((phase) => (
          <button
            key={phase.id}
            type="button"
            className="at-surface block w-full border p-4 text-left"
            onClick={() => onOpenPhase(phase.id)}
          >
            <b>{phase.label}</b>
            <p className="at-text-support text-sm">{phase.cover.goal}</p>
          </button>
        ))}
      </div>
    ),

    // The cover of a phase.
    phaseCover: ({ phase, pages, onOpenPage, onNewPage }) => (
      <div className="mx-auto max-w-4xl space-y-3">
        <h1 className="text-xl font-bold">{phase.label}</h1>
        <p className="text-sm">{phase.cover.instructions}</p>
        {pages.map((page) => (
          <button
            key={page.slug}
            type="button"
            className="at-surface block w-full border p-4 text-left"
            onClick={() => onOpenPage(page.slug)}
          >
            <b>{page.title}</b>
            <p className="at-text-support text-sm">{page.summary}</p>
          </button>
        ))}
        {!isStaticReadOnlyMode() && (
          <button
            type="button"
            className="at-btn-primary px-3 py-1.5 text-xs"
            onClick={onNewPage}
          >
            New page
          </button>
        )}
      </div>
    ),

    // Atelier Impact.
    impactView: ({ report }) => (
      <div className="at-surface mx-auto max-w-4xl border p-6">
        <h1 className="mb-4 text-xl font-bold">Did the meetings help?</h1>
        <MeasureList measures={report.measures} />
      </div>
    ),
  },
};

export default client;
```

Restart `atelier serve`, and create an initiative with it: `atelier initiative create --title "Weekly meeting" --playbook meeting-notes`.

You can build your screens from the same parts as the embedded Playbook, which you import from `software-atelier/client`:

| Part                                   | What it shows                                                                |
| -------------------------------------- | ---------------------------------------------------------------------------- |
| `MeasureList`                          | Measures with their target and result                                        |
| `MeasureEditor`                        | A form for the measures, the summary, and the outcome of the initiative      |
| `CheckMeasuresButton`                  | A button that asks an agent to find out the results                          |
| `MeasureScore`, `OutcomeBadge`         | How many measures were met, and what this says about the initiative          |
| `ImpactTiles`, `impactTilesOf`         | A row of numbers, and those that Core knows about every initiative           |
| `PhaseCommentsChart`, `ClaimTimeChart` | In which phases the user commented, and how long signals waited for an agent |

## Blocks, placeholders, views, and hooks (`client.tsx`)

Export a `PlaybookClient` if you bring a Playbook, and otherwise a `WorkspaceClientExtension`, with any combination of:

- `blocks`: parts of a page. A page template names them in `blocks`, and a page can show one with `[[<id>:block:<name>]]`
- `placeholders`: other things that a page can show with `[[<id>:<kind>:<name>]]`, by their kind
- `sidebarViews`: lists or other screens in the sidebar, either top-level or nested under a specific phase via `phase` and optional `phaseBadgeCount`
- `views` (`PlaybookViewsSpec`): the three screens of a Playbook, `iterationPhaseExtras`, right-click outline `contextActions` (which can show a dialog with `openDialog`), `pageStatus` above the text of each page, and custom `AgentActivityBar` `formatSignalLabel`

`InitiativeLink` is a link to something in the initiative that the tab shows. For example, `<InitiativeLink path="/views/decisions">Decisions</InitiativeLink>` opens `/initiatives/billing/views/decisions`. In the text of a page, write the complete address, or `page:<slug>` for another page.

A placeholder has a line of its own in the page. `<id>` is the id of your extension, such as `[[reviews:reviewer:sam]]`. This way, two extensions can use the same kind.

Atelier registers what you export, with the same id as on the server. If `views` are for a Playbook that your extension does not bring or extend, set `playbookId` to its id.

Use `useDraft(id, empty)` instead of `useState` for text the user types, so that it survives a reload. It is kept for each browser tab and initiative until you set it back to `empty`.

Use `contributorUrl({ extension: "<id>" }, path)` for the address of one of your routes, or `{ playbook: "<id>" }` if you bring a Playbook. `listRecords`, `upsertRecord`, and `deleteRecord` take the same first argument. Attach `data-atelier-target="<kind>:<id>"` on custom rendered cards or SVG elements so Core's comment spotlight highlights them automatically.

```tsx
import {
  type BlockRenderProps,
  type WorkspaceClientExtension,
} from "software-atelier/client";

function SummaryBlock({ page }: BlockRenderProps) {
  return (
    <div
      className="at-surface border p-3"
      data-atelier-target={`summary:${page.slug}`}
    >
      {page.title}
    </div>
  );
}

const extension: WorkspaceClientExtension = {
  // The Playbook that the views are for.
  playbookId: "hyperagentic",
  blocks: {
    "custom-summary": SummaryBlock,
  },
  views: {
    formatSignalLabel: (sig) =>
      sig.tasks[0]?.action === "custom-run" ? "Running custom check" : null,
  },
};

export default extension;
```

`atelier export` includes the code of your extension as well.

Your code can import `react`, `react/jsx-runtime`, `software-atelier/client`, and `software-atelier/model`, and everything that these export. This also works in the standalone program, which has no npm packages.

While `atelier serve` is running, saving a file in `extensions/` rebuilds the client and reloads open browser tabs. If the build fails, the error is printed in the terminal and the last working version stays in place. Restart the server after changing `server.ts`. A running `atelier listen` does not need a restart if it is holding back work because a Playbook failed to load. It starts again by itself when a file in `extensions/` changes.

## Package entrypoints

| Import path                  | Purpose                                                                                                                                           |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `software-atelier`           | `AtelierService`, `PlaybookRegistry`, `startAtelierServer`, `createAtelierAppWithExtensions`, `runCli`, repositories, and `PlaybookServerContext` |
| `software-atelier/client`    | `PlaybookClient`, `WorkspaceClientExtension`, `contributorUrl`, `MarkdownViewer`, `MeasureList`, `HoverTip`, `useDraft`, and API helpers          |
| `software-atelier/model`     | Methodology-agnostic Core domain types, `PlaybookBundle` contract, and drift, search, validation, and Markdown patch engines                      |
| `software-atelier/playbooks` | Embedded `HYPERAGENTIC_PLAYBOOK_BUNDLE` and templates                                                                                             |
| `software-atelier/cli`       | `runCli(argv, { playbooks })` Core CLI entrypoint (the default executable composition root lives in `src/bin.ts`)                                 |
| `software-atelier/skill`     | Raw `SKILL.md` file                                                                                                                               |
