# Extend Atelier

An extension adds something to Atelier: a Playbook with its own phases and records, a view, an operation, routes, or a source of keys for models. The Playbook that comes with Atelier uses the same interface, so yours can do everything that it does.

There are two ways to write one:

- A folder in `.atelier/extensions/` of a project. Atelier loads it once you [allow it](#allow-an-extension). The next sections are about this.
- An npm package, if you want to use it in several projects. See [Share an extension as a package](#share-an-extension-as-a-package).

An extension runs with your rights, on the server and in the browser. Only use one that you trust.

## Allow an extension

An extension can come from somebody else, for example with a `git pull`. So Atelier runs no code of an extension before you allow it, and asks again when its code changes:

1. Start `atelier serve`, and open the address in your browser. The terminal also says which extensions wait.
2. Choose **Show** in the message at the bottom. It names the folder of the extension, where its code runs, and the packages and files from elsewhere that it uses.
3. Look at the code, and choose **Allow**.

A new extension works at once, without a restart. If the server already runs older server code of it, the message tells you to restart `atelier serve`. Only the browser can allow an extension. No command can, so an agent cannot do it for you with one.

Your answer covers all code that can run:

- every file in the folder of the extension, apart from hidden files, and `.md`, `.txt`, `.yaml`, and `.yml` files, that no code imports
- every file that the code imports, also from outside the folder
- every npm package that it imports, with all of its files, and the packages that those import

So Atelier also asks again after you update such a package. It does not ask about a `playbook.yaml` or a template, because Atelier only reads these.

When the extension runs, Atelier checks each file again before Bun loads it. If a file changed, or the extension imports one that you were not asked about, the import fails. For this, an extension has to follow three rules:

- Write the path of an import as plain text. `import("./" + name)` works only for files in the folder of the extension.
- Install every package that you import. Bun does not download one that is missing.
- Do not use [macros](https://bun.sh/docs/bundler/macros), because they run while Bun builds the code.

Atelier cannot check what code reads and runs in other ways, such as text that it passes to `eval`, a worker, or a program that it starts. Look for this when you decide.

What you allow is saved on your machine, for this workspace, and not in the project. Everybody who works on the project decides for their own machine, and a second clone or a Git worktree asks again.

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

`registerRoutes` gets `{ router, needs, id, basePath, atelier, events, readProjectFile }`. `readProjectFile(path)` gives the text of a file beside the workspace, and null for one that is hidden or can have secrets. `atelier` reads and changes the initiative in the address:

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

### Say what a route needs

Each person, key, and role has [permissions](../reference/permissions-and-keys.md#permissions). `needs` says which one a route takes. Put it between the path and the handler:

```ts
router.post("/reviews/:id/close", needs("write"), async (c) => {
  // Runs only for somebody who may change pages and records.
});
```

| Use                                                      | For a route that                                       |
| -------------------------------------------------------- | ------------------------------------------------------ |
| `read`                                                   | only shows something                                   |
| `comment`                                                | writes a comment or a reply                            |
| `write`                                                  | changes pages, records, or the initiative              |
| `decide`                                                 | accepts what is proposed, or answers what agents ask   |
| `send-work`                                              | gives work to agents                                   |
| `see-output`                                             | shows what agents print                                |
| `take-work`                                              | takes tasks or finishes them                           |
| a short name from `access` of your Playbook or extension | does something that only your extension knows          |
| `person`                                                 | a person may use in a browser, and no command or agent |
| `admin`                                                  | an admin may use in a browser                          |

Without `needs`, a route with `get` needs `read`, and any other route needs `send-work`. A name that does not exist stops the routes of the extension from loading, and the message says which one.

`needs` checks who may start the route. What the route then saves through `atelier` is checked again: pages, records, and the initiative take `write`, and the daily limit for agents takes an admin. So a route that only needs `read` cannot change a record for somebody who only has `read`.

Some routes have to save something as part of their own work, also for somebody without `write`. For example, whoever may answer a question does not have to be able to edit all questions. Name the collections in `saves`:

```ts
router.post(
  "/reviews/:id/answer",
  needs("decide", { saves: ["reviews"] }),
  async (c) => {
    // Can save records of `reviews`, and nothing else.
  },
);
```

Use `phases` in the list if the route turns on phases of the initiative. Only name what the route itself writes, because everybody who has the permission can then change it through this route.

## Operations (`server.ts`)

An operation says the same with `permission`, such as `permission: "write"`. It has to be a permission of Atelier or of the same extension. Without it, the operation needs `send-work`. An operation can also have `saves`, as in [Say what a route needs](#say-what-a-route-needs). It counts only together with `permission`. If a route or another operation runs the operation, the `saves` of both count.

### Add a permission of your own

If none of the permissions of Atelier fits, export `access` from `server.ts`. A `PlaybookBundle` has it as a field:

```ts
import type { AccessContribution } from "software-atelier/model";

export const access: AccessContribution = {
  permissions: [
    { name: "publish", description: "Publish pages on the website" },
  ],
  sets: [{ name: "edit", title: "Edit", permissions: ["publish"] }],
};
```

- Use short names. Atelier puts the id of your extension in front, so the permission above is `reviews.publish`. In `needs` and `permission`, the short name is enough.
- A set can only name your own permissions. If it has the name of a set of Atelier or of the Playbook that you extend, as `edit` here, your permissions are added to that set. Otherwise it is a new one.
- If you rename or split a permission, write its old names in `replaces`. Whoever had one of them gets the new one.

Nobody has a new permission at first, also not with a set that you add it to. An admin sees who would get it, and [confirms it](manage-keys-and-people.md#say-who-gets-the-permissions-of-an-extension).

In the browser, `mayDo` says whether the person may do something, so that you can leave out a button that would not work. It takes the whole name, such as `mayDo("reviews.publish")`, and is always false in an exported website. The server checks the route in any case.

Operations run in the server, also if a command starts them. They have the folder and the environment of `atelier serve`, and what they print appears in its terminal. A relative path in their input means the folder of the server.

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
- `sendTask` asks an agent for more work. It is from whoever runs the operation. If your operation goes on with work of the same origin by itself, and nobody asked for the next step, pass that origin as the second argument. The new task is then from whoever sent the one before, if the caller has it. If an operation saves pages for such a task, pass the `origin` of the task and the ids from `saved` to `noteSaved`. Atelier adds them to the `changed` list of the unfinished task with that origin, so it knows which pages the work reached, also when an external agent ran the operation. Without such a task, nothing is recorded. With crash recovery active, the list is saved together with the pages: if the operation throws, neither is kept.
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

Atelier keeps a list of what was done with each key. It says "Created" or "Changed" for a record. If something else fits better, such as "Finished", give the collection a `whatHappened` function. It gets the data after and before the change and returns the word, or `undefined` for the usual one. The names in `createdBy` and `updatedBy` of a record come from Atelier. In code for the browser, show them with `SavedBy` from `software-atelier/client`.

Core does the rest. It saves each record in a file of its own, and adds commands, routes, search, and drift. Commands work through the server, so keep `atelier serve` running for these:

```bash
atelier initiative create --title "Outage in May" --playbook incidents
atelier incidents record upsert actions --initiative outage-in-may --json '{"title": "Add an alert", "owner": "Sam"}'
atelier incidents record get actions add-an-alert --initiative outage-in-may
```

`validate` gets what somebody wants to save, and returns what Atelier saves. If it throws an error, nothing is saved, and the user or the agent sees the text. The type `PlaybookBundle` describes everything else that a Playbook can define, such as `alignment` and `archive` for the states of pages and for iterations, `validators`, `roles`, `checkRecordSave`, and `checkRecordDelete`. If `checkRecordDelete` throws an error, the record is not deleted, and the user or the agent sees the text. Both of these checks get `mayDecide`. If it is false, whoever saves or deletes the record may not accept what is proposed or answer what agents ask, so refuse a change that does. `checkRecordSave` also gets `actor`, who saves, and `saidByDecider`. If a record links to what somebody said, call it with the `actor` of the comment or the `by` that you saved, and refuse the link if it returns false. The embedded Playbook in [`src/playbooks/hyperagentic/`](https://github.com/fardjad/software-atelier/tree/main/src/playbooks/hyperagentic) uses all of it.

### Add roles for the built-in agents

`roles` of the `PlaybookBundle` has two parts. Its `roles` are the roles that you add, and its `auto` says which role gets an action with **Auto**:

```ts
roles: {
  roles: [
    {
      id: "investigator",
      name: "Investigator",
      work: "Finds out what happened",
      editsProjectFiles: false,
      systemInstructions: "Read the logs, and write down what you find. Change nothing.",
    },
  ],
  auto: { investigate: "investigator" },
},
```

Atelier puts the id of your Playbook or extension in front, so this role is `incidents.investigator` in commands, in settings, and in saved records. Keep `id` short, and without a dot. In `auto`, in `needs` of a task origin, and in `chosenAgent` of a task that your code sends, the short name is enough. It means your own role first, and then one of the Playbook that you extend. If you compare a saved role, or get a `roleId`, it is the whole id.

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
        missing: ["Nobody has written what to change"],
        links: [],
      })),
  }),
  listAddablePages: ({ pages }) =>
    pages.filter((page) => page.pageType === "note").map((page) => page.slug),
};
```

- `id` is the slug of the main page, which comes first in `pages`. A page can be in several groups.
- `state` is `open`, `aligned`, or `settled`. A group that is not settled can only be archived with a reason.
- `missing` says what is missing, in a few words each, with the first thing to do at the start. Leave it out if nothing is.
- `links` are other things in the group, such as tasks, each with an `id`, a `title`, and `done`. With `page` and `anchor`, a click opens a place on a page.
- `listAddablePages` returns pages that the user can archive without a reason although they are not settled.

`onArchive` in your `playbookBundle` runs before pages are archived. It gets the groups, the copies of pages that stay, and the records, so that you can return in `artifacts` what the records can lose later, and take out records that leave with the pages. It also gets what is archived with a reason in `unready`, and where the user decided it in `basis`. Check that before the first change, and return it as `basis`. If earlier iterations change too, return their whole new `artifacts` in `iterations`, by id. If the hook throws an error, nothing is archived.

`onUnarchive` runs before pages come back from an iteration. Restore the records that left with them with `restoreRecord(collection, id, data)`, which saves them without `checkRecordSave`, so that they stay as they were. `returning` has the pages with the iteration that each one comes from, and `remaining` has what is left of these iterations. Return the new `artifacts` and `collections` for the id of each iteration that changes. An iteration without pages is deleted, unless you return `isNeeded: true` for it. Without `onUnarchive`, only the pages and their links come back.

`onDeletePages` says what goes with pages that somebody deletes. Core also calls it to show that list first, with `isPreview: true`, so it only returns what should happen and changes nothing itself. `pages` has the pages that go, and `remainingPages` the ones that stay. Return `deleteRecords` and `saveRecords` for the records, which Core saves without `checkRecordSave`, `iterations` for those that change, and `effects` with a line for each thing that somebody should know about. Set `takesDecisionBack` if this needs the permission `decide`. If an agent has to say where the user decided it, set `needsBasis`, and check `basis` unless `isPreview` is true. If it throws an error, nothing is deleted, and the user or the agent sees the text.

Pages come back one at a time. If some only belong together, say so in `archive.groups(iteration)`, which returns an array of `{ id, pages }` with the slug of the main page in `id`.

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

- With the kind `waiting`, the entry says **Needs you** and links the records in `awaits`. It does so while `awaitedRecords` says that one of them is not settled. The bar at the bottom says the same.
- With the kind `stopped`, the entry says **Stopped**. It can have records in `awaits` too.
- `link` leads to a page, and with `anchor` to an element on it.
- Return `null` for no entry, and `undefined` for the usual one.
- A task that failed or was skipped always has the usual entry.

If your records keep which agent does the work, also add `saveChosenAgent`. Atelier calls it when somebody chooses another agent for a task that waits, with the id of the origin, the agent, and `records` and `upsertRecord`. Without an agent, **Auto** chooses. Otherwise, your next task goes to the agent of before, which may no longer accept it.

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

- `settledBy` is for a record that says who replied. The agent then also works for that person. Without it, that is whoever saved the reply in the browser.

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

The controller only calls `getKey` after you [allowed the extension](#allow-an-extension) and chose it under **Agents > Connections**. If its code changes, the roles that use it wait until you allow it again. If the controller already loaded the older code, it also has to be restarted. The server loads the same `server.ts` when it starts, so do not log in at the top level of the file. Atelier does not show the text of errors from `getKey`, because it could contain a login.

## Sign people in with SSO (`server.ts`)

SSO means that people sign in with an account that they have already, for example at their company. Atelier has no code for any provider. An extension adds it with `auth`, and an admin then [chooses the extension](use-sso.md). Your code says who somebody is and what they may do. Atelier gives them keys, and checks each request as for everybody else.

`provider` in this example stands for your own code, or for a package for your provider:

```ts
import type { AuthProvider } from "software-atelier";
import { provider } from "./provider.ts";

const COOKIE = "acme-state";

export const auth: AuthProvider = {
  title: "Acme",
  issuer: "https://login.acme.example",

  async startSignIn(callbackUrl) {
    const state = crypto.randomUUID();
    return new Response(null, {
      status: 302,
      headers: {
        Location: provider.address(callbackUrl, state),
        "Set-Cookie": `${COOKIE}=${state}; Path=/api/sso; Max-Age=600; HttpOnly; SameSite=Lax`,
      },
    });
  },

  async finishSignIn(request) {
    const answer = new URL(request.url).searchParams;
    const cookies = request.headers.get("Cookie") ?? "";
    const started = new RegExp(`${COOKIE}=([\\w-]+)`).exec(cookies)?.[1];
    if (!started || answer.get("state") !== started) return undefined;
    const user = await provider.userOf(answer.get("code"));
    return { externalId: user.id, name: user.name };
  },

  async rightsOf(externalId) {
    const user = await provider.find(externalId);
    if (!user?.isActive) return undefined;
    return {
      lists: { allow: [{ set: "read-and-comment" }], block: [] },
      admin: user.groups.includes("atelier-admins"),
    };
  },
};
```

This is what happens when somebody signs in:

1. They choose **Sign in with Acme**. Atelier calls `startSignIn` and sends the browser where your answer says.
2. The provider sends the browser back to `callbackUrl`, which is `/api/sso/callback` of the server. Tell your provider that this address is allowed. With [a public address](reach-atelier-from-other-machines.md), it starts with that one.
3. Atelier calls `finishSignIn` with that request, and then `rightsOf`. If one of them returns `undefined`, the person does not get in, and Atelier saves nothing about them.
4. Otherwise Atelier finds the person by `issuer` and `externalId`, or adds a new one. The browser asks once more, "This signs you in as Ann", and gets its key.

`issuer` is the address of your provider. The same `externalId` at two providers is two people, also if two workspaces use an extension with the same id. If your extension can ask different providers, such as one server for each company, return the address of the one that it asks. After a change, everybody is a new person.

What `finishSignIn` has to do:

- **Check that this browser started the sign-in**, as with the cookie above. Without that, somebody could make another person sign in with the wrong account.
- **Return an `externalId` that never changes and that nobody else gets later.** An email address or a user name can move to another person, who would then get their access.
- **Add what `rightsOf` needs later as `claims`**, if your provider says it only at the sign-in. Atelier saves it as JSON of at most 64 KB on the machine of the server, so do not put a secret there.

If your provider sends a form instead of an address with parameters, `request` is a `POST`. The cookie then needs `SameSite=None; Secure`, which works only with `https`.

What `rightsOf` returns:

| Field         | Meaning                                                                                                                                   |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `lists`       | What they may do. `allow` is `"everything"`, or a list of `{ set }` and `{ permission }`. `block` takes single permissions away           |
| `initiatives` | The ids of the initiatives that they can open, as in the address of the browser. Without it, all of them, also later ones                 |
| `admin`       | Whether they are an admin in their browser. A command line or a program never is. An admin can run code on the machine of the server      |
| `keysEndAt`   | When all of their keys end, as an ISO date. Set it if you know only from the sign-in what they may do, so that they have to sign in again |

Atelier calls `rightsOf` again and again while somebody works, also for their command line and for work that they sent. It keeps an answer for 30 seconds, so a change at your provider counts after about that time, and at the latest after a minute. Answer within 5 seconds. **Throw an error if you do not know**, for example because the provider is down. The person then waits, and goes on by themselves later. `undefined` means no, and stops their keys and their work.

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

A Playbook has to bring two screens. Core has none of its own, because every Playbook works in its own way. Core provides what is around them, such as the header, the sidebar, and the addresses.

| Screen                        | Name in `views`  |
| ----------------------------- | ---------------- |
| The overview of an initiative | `initiativeHome` |
| The cover of a phase          | `phaseCover`     |

If one is missing, Atelier says which one instead of showing it, and the rest of the browser still works. In TypeScript, the type `PlaybookClient` makes sure that you have both. An extension that adds something to an existing Playbook does not need them.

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

The second one is `client.tsx`, with the two screens:

```tsx
import { mayDo, type PlaybookClient } from "software-atelier/client";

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
        {pages.length === 0 && <p>There are no topics yet.</p>}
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
        {mayDo("write") && (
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
  },
};

export default client;
```

Restart `atelier serve`, and create an initiative with it: `atelier initiative create --title "Weekly meeting" --playbook meeting-notes`.

To show what your Playbook stores in its record collections, use `snapshot.records` in a screen, or add a view to `sidebarViews`.

## Blocks, placeholders, views, and hooks (`client.tsx`)

Export a `PlaybookClient` if you bring a Playbook, and otherwise a `WorkspaceClientExtension`, with any combination of:

- `blocks`: parts of a page. A page template names them in `blocks`, and a page can show one with `[[<id>:block:<name>]]`
- `placeholders`: other things that a page can show with `[[<id>:<kind>:<name>]]`, by their kind
- `sidebarViews`: lists or other screens in the sidebar, either top-level or nested under a specific phase via `phase` and optional `phaseBadgeCount`. With `first: true`, the view is above the pages of its phase. A view gets `onArchive(page?)`, which opens the dialog **Archive**, with this page and its group selected, or everything settled. It is missing if this person can archive nothing
- `views` (`PlaybookViewsSpec`): the two screens of a Playbook, `iterationExtras` for something about a whole iteration, `iterationPhaseExtras` for one of its phases, `iterationPageExtras` for what it has of a page besides the text, `iterationRecords` for the records that a copy of a page shows as they were, `archiveBasis` for where somebody decided to archive what was not ready, `unarchiveNote` for what somebody should know before pages come back, `offersActions` to hide the actions of a page type on some pages, right-click outline `contextActions` (which can show a dialog with `openDialog`), `pageStatus` above the text of each page, `pagesWaitingForUser` for the pages that the sidebar marks, and custom `AgentActivityBar` `formatSignalLabel`

`InitiativeLink` is a link to something in the initiative that the tab shows. For example, `<InitiativeLink path="/views/decisions">Decisions</InitiativeLink>` opens `/initiatives/billing/views/decisions`. In the text of a page, write the complete address, or `page:<slug>` for another page.

`scrollToAnchor(anchor)` scrolls to the element with that `id`, and waits for it if it is not there yet. An address with `#<id>` does the same when somebody opens it, so give an element an `id` if people should be able to link to it. `recordAnchor(id)` from `software-atelier/model` is the `id` for the card of a record.

When something changes, Atelier compares the text on the screen, also in your screens, and lights up what is different. Two attributes change this:

- `data-atelier-quiet` on an element whose text changes all the time, such as a clock. Nothing in it lights up.
- `data-atelier-screen` on an element with an `id` that is a whole screen. A link to it scrolls there, and does not light it up.

Change what is there instead of building it again: give the items of a list a stable `key`, and do not define a component inside another one. Otherwise React replaces the elements, and their scroll position and selection are lost.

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

`atelier export` includes the code of your extension as well, if you allowed it.

Your code can import `react`, `react/jsx-runtime`, `react-dom`, `react-dom/client`, `software-atelier/client`, and `software-atelier/model`, and everything that these export. This also works in the standalone program, which has no npm packages. Your extension shares these with Atelier, so a package that needs React uses the same one.

Each extension is built on its own, and an error in one does not stop the others. `client.tsx` and what it imports cannot use `await` at the top level of a file.

While you write an extension, Atelier asks you to allow it after each change of its code. Once you do, it builds the code for the browser, and open tabs replace what your extension shows. The page does not load again, and everything else stays. What your components keep in `useState` starts again. Until then, and if the build fails, the last version that worked stays in place. The terminal shows why a build failed. After you changed `server.ts` or something that it imports, also restart the server. Until then, every command that needs the server stops and says so. This counts too if the extension failed to load: fix the mistake, and restart. To notice the fix, Atelier follows the imports as they are written. So in an extension that failed to load, it misses a change of a file that the extension only reads with `fs`, of one that it names in `import()` or in a computed `require`, and of one behind a path alias of `tsconfig.json`. Restart the server yourself then. A change of `playbook.yaml` or of the templates needs no restart. A running `atelier listen` loads no extensions, so it needs no restart either. It waits while the server runs older code than the extensions on disk. Work of an initiative whose Playbook failed to load is held back until the server was restarted with the fix.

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

| Import path                    | What it has                                                                                                                                                                       |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `software-atelier`             | `createAtelier`, `PlaybookRegistry`, `startAtelierServer`, `createAtelierAppWithExtensions`, `runCli`, `FilesystemRepository`, and `PlaybookServerContext`                        |
| `software-atelier/application` | Types for application code: `Atelier` and `InitiativeSnapshot`                                                                                                                    |
| `software-atelier/client`      | What the code for the browser needs: `PlaybookClient`, `WorkspaceClientExtension`, `contributorUrl`, `MarkdownViewer`, `HoverTip`, `useDraft`, and functions that call the server |
| `software-atelier/model`       | The types of Core, such as `PlaybookBundle`, `Operation`, and `Page`, and its rules for drift, search, validation, and changes of Markdown                                        |
| `software-atelier/playbooks`   | The embedded Playbook: `EMBEDDED_PLAYBOOK_BUNDLES`, `HYPERAGENTIC_PLAYBOOK_BUNDLE`, and its page templates                                                                        |
| `software-atelier/cli`         | `startCli(argv, { playbooks })` and `runCli`, the program without any Playbook                                                                                                    |
| `software-atelier/skill`       | The file `SKILL.md`                                                                                                                                                               |

Use `createAtelier(repo, events, { playbooks })` if a library caller needs the same interface as a route. It works on the files directly and needs no login, so use it only in programs that may do everything you may. Pass your adapters, such as a `FilesystemRepository` and an `InMemoryEventBus`. To host the server, pass `repo` and `events` to `startAtelierServer` or `createAtelierAppWithExtensions`, and pass your bundles in `atelierOptions.playbooks`.

`createAtelierAppWithExtensions` also needs `address`, the address that people open in their browser, such as `http://localhost:4173`. Both give you `signInLinks`, which makes links to sign in with. Print one that `signInLinks.first()` returns, because nobody gets in without a link. It returns null if your browser is signed in already.

These also run only the extensions that somebody allowed in the browser, and `loadWorkspaceExtensions` returns only those. `buildClient` writes them to `extensions.js` and `extensions.css` beside `client.js` if you pass `workspaceDir`, and leaves out the others.
