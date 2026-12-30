# Extend Atelier

An extension adds something to Atelier: a Playbook with its own phases and records, a view, an operation, routes, or a source of keys for models. The Playbook that comes with Atelier uses the same interface, so yours can do everything that it does.

There are two ways to write one:

- A folder in `.atelier/extensions/` of a project. Atelier loads it when it starts. The next sections are about this.
- An npm package, if you want to use it in several projects. See [Share an extension as a package](#share-an-extension-as-a-package).

An extension runs with your rights, on the server and in the browser. Only use one that you trust.

## The folder of an extension

Every file is optional, but there has to be a `playbook.yaml`, a `server.ts`, or a `client.tsx`.

```text
.atelier/extensions/<folder>/
├── playbook.yaml        # a Playbook of its own, or something for another one
├── templates/*.yaml     # page templates, if you do not want them in playbook.yaml
├── server.ts            # operations, routes, and keys for models
└── client.tsx           # screens, views in the sidebar, blocks, and placeholders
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

Core gives an extension neither its own [Hono](https://hono.dev/) app nor the paths of files in the workspace. It creates a router for each one and mounts it at the address in the table above, so a route always belongs to one initiative.

`registerRoutes` gets `{ router, id, basePath, atelier, events }`. `atelier` reads and changes the initiative in the address:

```ts
import type { PlaybookServerContext } from "software-atelier";

export function registerRoutes({
  router,
  id,
  atelier,
}: PlaybookServerContext): void {
  router.get("/summary", async (c) => {
    const snap = await atelier.getSnapshot();
    return c.json({
      extension: id,
      title: snap.initiative.title,
      pages: snap.pages.length,
    });
  });
}
```

If the folder is called `reviews`, the address is `/api/initiatives/<initiative>/extensions/reviews/summary`. A route cannot start with `records`, `operations`, `templates`, or `phases`, because Core has these.

Import `Atelier` and `InitiativeSnapshot` as types from `software-atelier/application`. `Atelier` reads snapshots and individual records, saves and deletes records, updates the initiative, runs operations, and reads or sends signals. Use `runExclusive` when a write depends on an earlier read. For page edits, run `apply-change-set` with the revisions you read from the snapshot.

## Operations (`server.ts`)

Operations run in the web app, also if a command starts them. They have the folder and the environment of `atelier serve`, and what they print appears in its terminal. A relative path in their input means the folder of the web app.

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
- The result can be anything, so the CLI prints it as JSON. To print short text instead, give the operation a `text` function, which gets a result without conflicts and returns a string. `operationText` from `software-atelier/model` writes the usual form, with one line for each field. Atelier shows the first lines of a long text, and all of it with `--no-limit`. Conflicts then go to the error output. Scripts add `--format json`.
- `applyChangeSet` checks every edit before it writes anything. Use one call for everything that belongs together. With crash recovery active, Atelier collects workspace writes until the operation returns. If the operation throws, it discards those writes, including edits from earlier calls to `applyChangeSet`. If disk writes fail while committing an operation that returned, Atelier preserves the prepared multi-file change for recovery. Any effects outside the workspace are the operation's responsibility.
- `sendTask` asks an agent for more work. If an operation saves pages for such a task, pass the `origin` of the task and the ids from `saved` to `noteSaved`. Atelier adds them to the `changed` list of the unfinished task with that origin, so it knows which pages the work reached, also when an external agent ran the operation. Without such a task, nothing is recorded. With crash recovery active, the list is saved together with the pages: if the operation throws, neither is kept.
- `noteAligned` does the same for pages that the operation reconciled, also without saving them. Pass each page with the fingerprint of what you reconciled it with, which is the `contentHash` of that record in `drift.nodes`. It is kept as `aligned` in the task. `listTasks` returns the tasks of the initiative, also finished ones, and `reconciled` in a drift reason is the fingerprint that the page has now. Together, they show what stopped work left behind.
- A name can be used only once across Core, Playbooks, and extensions. It cannot be `record`, `template`, or `phase`, because the command has these already.

A Playbook can also list its operations in `operations` of its `playbookBundle`.

## A Playbook with records (`server.ts`)

`playbook.yaml` is enough for phases and page templates. A Playbook that has records, operations, rules, or roles exports a `playbookBundle` from `server.ts` instead. `manifest` has the same fields as the YAML file. This one has a list of actions to take after an incident:

```ts
import type { PlaybookBundle } from "software-atelier/model";

export const playbookBundle: PlaybookBundle = {
  manifest: {
    id: "incidents",
    name: "Incident review",
    description: "Find out what happened, and what to change.",
    version: "1.0.0",
    phases: [
      {
        id: "follow-up",
        label: "Follow up",
        shortLabel: "Follow up",
        order: 1,
        defaultEnabled: true,
        cover: { goal: "It does not happen again.", instructions: "", outcomes: [] },
        completionCriteria: [],
      },
    ],
    templates: [],
  },
  collections: [
    {
      id: "actions",
      label: "Actions",
      cardinality: "list",
      phase: "follow-up",
      // A new record without an id gets one from this field.
      idFrom: "title",
      validate: (data) => {
        const { title, owner } = data as Record<string, unknown>;
        if (typeof title !== "string" || typeof owner !== "string") {
          throw new Error("An action needs a title and an owner.");
        }
        return { title, owner };
      },
      summarize: ({ title, owner }) => ({
        title: String(title),
        searchText: `${title} ${owner}`,
      }),
    },
  ],
};
```

A record drifts when something that it builds on changes, and Reconcile confirms that it still fits. If confirming cannot settle the records of a collection, such as a review that has to be done again, give the collection a `noReconcile` text that says what settles them. Reconcile in the browser then leaves them out, and `atelier reconcile` shows your text if somebody names one. An operation can still reconcile them with `ctx.reconcile`, and it has to, because nothing else clears their mark.

Agents see each record as one line in the lists that they read, with the title from `summarize`. To show more, such as the owner of an action, give the collection a `line` function that returns that text. Atelier adds the id and the revision.

Core does the rest. It saves each record in a file of its own, and adds commands, routes, search, and drift. Commands work through the web app, so keep `atelier serve` running for these:

```bash
atelier initiative create --title "Outage in May" --playbook incidents
atelier incidents record upsert actions --initiative outage-in-may --json '{"title": "Add an alert", "owner": "Sam"}'
atelier incidents record get actions add-an-alert --initiative outage-in-may
```

`validate` gets what somebody wants to save, and returns what Atelier saves. If it throws an error, nothing is saved, and the user or the agent sees the text. The type `PlaybookBundle` describes everything else that a Playbook can define, such as `alignment` and `archive` for the states of pages and for iterations, `validators`, `roles`, `checkRecordSave`, and `checkRecordDelete`. If `checkRecordDelete` throws an error, the record is not deleted, and the user or the agent sees the text. The embedded Playbook in [`src/playbooks/hyperagentic/`](https://github.com/fardjad/software-atelier/tree/main/src/playbooks/hyperagentic) uses all of it.

### Group pages that belong together

If pages of several phases belong together, such as a problem and its solution, return them from `groupPages` in `alignment`. The sidebar then has a switch with your `label`, and an iteration takes a group as a whole:

```ts
import type { AlignmentPolicy } from "software-atelier/model";

const alignment: AlignmentPolicy = {
  groupPages: ({ pages }) => ({
    label: "By incident",
    groups: pages
      .filter((page) => page.pageType === "incident")
      .map(({ slug }) => ({
        id: slug,
        pages: [
          slug,
          ...pages
            .filter((page) => page.dependsOn?.includes(slug))
            .map((page) => page.slug),
        ],
        state: "open",
        gap: "Nobody has written what to change",
        links: [],
      })),
  }),
  listAddablePages: ({ pages }) =>
    pages.filter((page) => page.pageType === "note").map((page) => page.slug),
};
```

- `id` is the slug of the main page, which comes first in `pages`. A page can be in several groups.
- `state` is `open`, `aligned`, or `settled`. Only a settled group can go into an iteration.
- `gap` says what is missing first, in a few words. Leave it out if nothing is.
- `links` are other things in the group, such as tasks, each with an `id`, a `title`, and `done`. With `page` and `anchor`, a click opens a place on a page.
- `listAddablePages` returns pages that the user can archive although they are not settled.

`onCloseIteration` in `archive` gets the groups and the copies of pages that stay, so that you can save in `artifacts` what the records can lose later.

To make text from those artifacts searchable, define `archive.searchEntries(iteration)` in your `playbookBundle`. Return an array of `{ id, title, body }`, or `undefined` if there is nothing to index. Use a different path segment for each `id` in the iteration. A hit shows as `Iteration #<number> · <title>` and opens the iteration. Core searches archived pages separately.

### Say in the inbox what a task needs

A Playbook can give work from its own records to agents with `taskOrigins`. When such a task is done, the inbox shows the summary of the agent. To say something else, add `inboxNotice` to the origin. It gets the id of the origin and the records, after `saveResult`:

```ts
import type { TaskOriginHandler } from "software-atelier/model";

const interviews: TaskOriginHandler = {
  kind: "interview",
  wantsResult: () => true,
  saveResult: async () => {},
  inboxNotice: (originId) => ({
    kind: "waiting",
    summary: "The interview waits for your reply.",
    awaits: [{ collection: "asks", id: originId }],
    link: { page: "research", label: "Open the page" },
  }),
};
```

- With the kind `waiting`, the entry says **Needs you** and links the records in `awaits`. It does so while `awaitedRecords` says that one of them is not settled. The bar at the top says the same.
- With the kind `stopped`, the entry says **Stopped**. It can have records in `awaits` too.
- `link` leads to a page, and with `anchor` to an element on it.
- Return `null` for no entry, and `undefined` for the usual one.
- A task that failed or was skipped always has the usual entry.

### Let agents wait for a record

A task can wait for a record of your Playbook. Add an entry for each such collection to `awaitedRecords` of the `PlaybookBundle`. It says when a record is settled, and, if built-in agents can ask the user about it, how the record is made, read, and saved with a reply:

```ts
import type { AwaitedRecordSupport } from "software-atelier/model";

const asks: AwaitedRecordSupport = {
  collection: "asks",
  isSettled: ({ data }) => data.status === "replied",
  create: (userRequest) => ({
    title: userRequest.title,
    text: userRequest.text,
    options: userRequest.options,
    status: "open",
  }),
  read: ({ data }) => ({
    title: String(data.title),
    text: String(data.text),
    options: [],
  }),
  reply: (record, { text }) => ({ ...record.data, status: "replied", text }),
  replyText: (record) => String(record.data.text),
};
```

- A built-in agent asks for a `UserRequest`: a title, a text, and optional options. The user replies with a `UserReply`: the positions of the selected options and free text.
- `create` saves a new record for a `UserRequest`; `read` turns a record back into a `UserRequest`; `reply` saves a `UserReply`; and `replyText` writes the reply in the words of the user.
- `isSettled` is required for every awaited collection. A collection with only `isSettled` can be used to wait for existing records. To let a built-in agent ask the user, provide all four methods above as well.

To mark pages in the sidebar, return their slugs from `pagesWaitingForUser` in the `views` of `client.tsx`.

### Say more in a result

A task origin in `taskOrigins` can ask for more than done, failed, or skipped. Each of its `resultFields` has a `name`, the JSON Schema of what an agent reports, and two functions. `tell` returns what the agent gets to read with its task, or null. `accept` runs when the agent finishes: it returns what to save in `result.resultFields`, or throws an error to refuse the result.

```ts
import type { ResultField } from "software-atelier/model";

const owner: ResultField = {
  name: "owner",
  schema: { type: "string", description: "Who looks after it from now on" },
  tell: () => "Say in `owner` who looks after it from now on.",
  accept: ({ result, reported }) => {
    if (result === "done" && !reported) {
      throw new Error("Name an owner, or do not finish the task as done.");
    }
    return reported;
  },
  show: (value) => [`Owner: ${value}`],
  option: {
    name: "owner",
    value: "<name>",
    help: "who looks after it from now on.",
    parse: (values) => values.at(-1),
  },
};
```

The agent tool takes a parameter with the name of the field, and `atelier finish` takes the `option`. `atelier --help` lists the options of the Playbooks that the program was started with, not those of extensions in the workspace. `show` returns the lines that other agents read about the result.

### Starting pages

A page template with `autoScaffold: true` gives each new initiative a page. If this page builds on others, name their slugs in `defaultDependsOn`. Atelier sets those that exist as `dependsOn`.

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
  ImpactTiles,
  impactTilesOf,
  isStaticReadOnlyMode,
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
        <ImpactTiles tiles={impactTilesOf(report)} />
      </div>
    ),
  },
};

export default client;
```

Restart `atelier serve`, and create an initiative with it: `atelier initiative create --title "Weekly meeting" --playbook meeting-notes`.

Core calculates the numbers in `report.numbers`. Store any results specific to your Playbook in its own record collections and render them in `impactView`.

To show a badge next to Atelier Impact in the sidebar, add `impactBadge(snapshot)` to `views` in `client.tsx`. Return the badge content, or `null` to leave it out. The snapshot has the initiative's records and the numbers in `snapshot.impact.numbers`.

You can build your screens from the same parts as the embedded Playbook, which you import from `software-atelier/client`:

| Part                                   | What it shows                                                                |
| -------------------------------------- | ---------------------------------------------------------------------------- |
| `ImpactTiles`, `impactTilesOf`         | A row of numbers, and those that Core knows about every initiative           |
| `PhaseCommentsChart`, `ClaimTimeChart` | In which phases the user commented, and how long signals waited for an agent |

## Blocks, placeholders, views, and hooks (`client.tsx`)

Export a `PlaybookClient` if you bring a Playbook, and otherwise a `WorkspaceClientExtension`, with any combination of:

- `blocks`: parts of a page. A page template names them in `blocks`, and a page can show one with `[[<id>:block:<name>]]`
- `placeholders`: other things that a page can show with `[[<id>:<kind>:<name>]]`, by their kind
- `sidebarViews`: lists or other screens in the sidebar, either top-level or nested under a specific phase via `phase` and optional `phaseBadgeCount`. With `first: true`, the view is above the pages of its phase. A view gets `onCloseIteration`, which opens the dialog **Close iteration**. It is missing if nothing can go into an iteration
- `views` (`PlaybookViewsSpec`): the three screens of a Playbook, `impactBadge` beside Atelier Impact in the sidebar, `iterationExtras` for something about a whole iteration, `iterationPhaseExtras` for one of its phases, `iterationRecords` for the records that a copy of a page shows as they were, right-click outline `contextActions` (which can show a dialog with `openDialog`), `pageStatus` above the text of each page, `pagesWaitingForUser` for the pages that the sidebar marks, and custom `AgentActivityBar` `formatSignalLabel`

`InitiativeLink` is a link to something in the initiative that the tab shows. For example, `<InitiativeLink path="/views/decisions">Decisions</InitiativeLink>` opens `/initiatives/billing/views/decisions`. In the text of a page, write the complete address, or `page:<slug>` for another page.

A placeholder has a line of its own in the page. `<id>` is the id of your extension, such as `[[reviews:reviewer:sam]]`. This way, two extensions can use the same kind.

Atelier registers what you export, with the same id as on the server. If `views` are for a Playbook that your extension does not bring or extend, set `playbookId` to its id.

Use `useDraft(id, empty)` instead of `useState` for text the user types, so that it survives a reload. It is kept for each browser tab and initiative until you set it back to `empty`.

Use `contributorUrl({ extension: "<id>" }, path)` for the address of one of your routes, or `{ playbook: "<id>" }` if you bring a Playbook. `listRecords`, `upsertRecord`, and `deleteRecord` take the same first argument. So that the user can comment on something that you show, give its element one of these attributes:

- `data-atelier-target="<kind>:<id>"` for a thing of your own. A comment about it says which one it was, and the browser highlights it.
- `data-atelier-artifact="record:<collection>:<id>"` for a card that shows a record. A comment about a text in it then belongs to this record, and `atelier validate` finds the comment if the record is deleted.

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

While `atelier serve` is running, saving a file in `extensions/` rebuilds the client and reloads open browser tabs. If the build fails, the error is printed in the terminal and the last working version stays in place. Restart the server after changing `server.ts`, something that it imports, or adding a `server.ts`. Until then, every command that needs the web app stops and says so. This counts too if the extension failed to load: fix the mistake, and restart. To notice the fix, Atelier follows the imports as they are written. So in an extension that failed to load, it misses a change of a file that the extension only reads with `fs`, of one that it names in `import()` or in a computed `require`, and of one behind a path alias of `tsconfig.json`. Restart the web app yourself then. A change of `playbook.yaml` or of the templates needs no restart. A running `atelier listen` loads no extensions, so it needs no restart either. It waits while the web app runs older code than the extensions on disk. Work of an initiative whose Playbook failed to load is held back until the web app was restarted with the fix.

## Share an extension as a package

To use the same extension in several projects, put its code in an npm package. Each project then has a small folder in `.atelier/extensions/` that takes over what the package exports. For a package `@acme/atelier-incidents`, `server.ts` is:

```ts
export * from "@acme/atelier-incidents/server";
```

and `client.tsx` is:

```tsx
export { default } from "@acme/atelier-incidents/client";
```

The package has to be installed in the project, for example with `bun add -d @acme/atelier-incidents`. This works with every way to install Atelier.

## Use Atelier as a library

`software-atelier` is also an npm package that you can start from your own program. This one works like `atelier`, and you can pass it more Playbooks. They still need a `client.tsx` in the workspace for their screens:

```ts
import { startCli } from "software-atelier/cli";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "software-atelier/playbooks";

await startCli(process.argv.slice(2), { playbooks: EMBEDDED_PLAYBOOK_BUNDLES });
```

`runCli` does the same, but throws an error if a command fails, instead of showing it and ending the program.

You can import these:

| Import path                    | What it has                                                                                                                                                                                       |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `software-atelier`             | `createAtelier`, `PlaybookRegistry`, `startAtelierServer`, `createAtelierAppWithExtensions`, `runCli`, `FilesystemRepository`, and `PlaybookServerContext`                                        |
| `software-atelier/application` | Types for application code: `Atelier` and `InitiativeSnapshot`                                                                                                                                    |
| `software-atelier/client`      | What the code for the browser needs: `PlaybookClient`, `WorkspaceClientExtension`, `contributorUrl`, `MarkdownViewer`, `ImpactTiles`, `HoverTip`, `useDraft`, and functions that call the web app |
| `software-atelier/model`       | The types of Core, such as `PlaybookBundle`, `Operation`, and `Page`, and its rules for drift, search, validation, and changes of Markdown                                                        |
| `software-atelier/playbooks`   | The embedded Playbook: `EMBEDDED_PLAYBOOK_BUNDLES`, `HYPERAGENTIC_PLAYBOOK_BUNDLE`, and its page templates                                                                                        |
| `software-atelier/cli`         | `startCli(argv, { playbooks })` and `runCli`, the program without any Playbook                                                                                                                    |
| `software-atelier/skill`       | The file `SKILL.md`                                                                                                                                                                               |

Use `createAtelier(repo, events, { playbooks })` if a library caller needs the same interface as a route. Pass your adapters, such as a `FilesystemRepository` and an `InMemoryEventBus`. To host the web app, pass `repo` and `events` to `startAtelierServer` or `createAtelierAppWithExtensions`, and pass your bundles in `atelierOptions.playbooks`.
