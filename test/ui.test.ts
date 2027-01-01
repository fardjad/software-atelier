/** What people do most in the browser, from the click to what the server saved. */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { openBrowser, type TestBrowser } from "./support/browser.ts";
import { serverWithLogin } from "./support/server.ts";
import { until } from "./support/turns.ts";

let web: Awaited<ReturnType<typeof serverWithLogin>>;
const open: TestBrowser[] = [];
beforeEach(async () => {
  web = await serverWithLogin({ second: "Second" });
});
afterEach(async () => {
  for (const browser of open.splice(0)) await browser.close();
  await web[Symbol.asyncDispose]();
});

const PROBLEM = "01-problem-brief";
const browse = async (path: string, token = web.keys.admin.token) => {
  for (const earlier of open.splice(0)) await earlier.close();
  const address = `/initiatives/first${path}`;
  const browser = await openBrowser(web.url, address, token);
  open.push(browser);
  return browser;
};
const snapshot = () => web.useCases.readSnapshot.getSnapshot();
const textOf = async (slug: string) =>
  (await snapshot()).pages.find((p) => p.slug === slug)?.body;
const save = (collection: string, id: string, data: object) =>
  web.useCases.saveRecord.upsertRecord(collection, data as never, id);

/** Only the problem "Slow", with an impact page if this names one. */
const problemWith = async (impact?: string) => {
  const { deletePages, savePage } = web.useCases;
  const pages = (await snapshot()).pages.map((p) => p.slug);
  await deletePages.deletePages({ pages });
  const text = { summary: "", body: "Text" };
  await savePage.upsertPage({
    ...{ slug: "slow", pageType: "problem-brief", phase: "discover" },
    ...{ ...text, title: "Slow" },
  });
  if (!impact) return;
  await savePage.upsertPage({
    ...{ slug: impact, pageType: "impact", phase: "impact" },
    ...{ ...text, title: "Faster", dependsOn: ["slow"] },
  });
};

const firstComment = () =>
  until("the comment", async () => (await snapshot()).comments[0]);

test("a question is answered with a click, and stops waiting", async () => {
  await save("questions", "color", {
    title: "Which color?",
    prompt: "Which color?",
    options: [
      { id: "red", label: "Red" },
      { id: "blue", label: "Blue" },
    ],
  });
  const browser = await browse("");
  await browser.click("QuestionWhich color?");
  await browser.click("Blue");
  await browser.click("Answer");
  const question = await until("the answer", async () => {
    const [found] = (await snapshot()).records.questions ?? [];
    return found?.data.status === "answered" ? found : undefined;
  });
  expect(JSON.stringify(question.data)).toContain('"blue"');
});

test("Accept counts as the approval of whoever clicks", async () => {
  await save("decisions", "one-key", {
    title: "Use one key",
    status: "proposed",
    verdict: "One key for each payment.",
  });
  const browser = await browse("/views/decisions");
  await browser.sees("One key for each payment.");
  await browser.click("Accept");
  const decision = await until("the approval", async () => {
    const [found] = (await snapshot()).records.decisions ?? [];
    return found?.data.status === "accepted" ? found : undefined;
  });
  expect(decision.data).toMatchObject({ approval: { kind: "button" } });
});

test("a comment on a page is sent to an agent together with its page", async () => {
  const browser = await browse(`/pages/${PROBLEM}`);
  await browser.fill(/^Write feedback/, "Say who is affected.");
  await browser.click("Send now");
  const { comments, signals } = await until("the comment", async () => {
    const found = await snapshot();
    return found.signals.length > 0 ? found : undefined;
  });
  expect(comments).toMatchObject([
    { body: "Say who is affected.", target: { id: PROBLEM } },
  ]);
  expect(signals).toHaveLength(1);
});

test("a page that somebody else changed meanwhile is not overwritten", async () => {
  const browser = await browse(`/pages/${PROBLEM}`);
  await browser.click("Edit");
  await browser.fill("Text of the page", "What I wrote");
  await web.useCases.savePage.upsertPage({
    slug: PROBLEM,
    phase: "discover",
    title: "Problem",
    summary: "",
    body: "What Kim wrote",
  });
  await browser.click("Save");
  await browser.sees("changed");
  expect(await textOf(PROBLEM)).toBe("What Kim wrote");
  // The own text is still there.
  expect(await browser.valueOf("Text of the page")).toBe("What I wrote");
});

test("the search leads to the page with the text", async () => {
  const browser = await browse("");
  await browser.click(/^Search/);
  await browser.fill(/^Search pages/, "who is affected");
  await browser.click(/^Who Is Affected/);
  await browser.sees("Guidance for the author");
  expect(browser.address()).toContain(`/initiatives/first/pages/${PROBLEM}`);
});

test("a new initiative opens, and the one before stays as it is", async () => {
  const browser = await browse("");
  await browser.click("New initiative");
  await browser.fill("Title", "Payment retries");
  await browser.click("Create initiative");
  await browser.sees("Initiative · Hyperagentic SoftwarePayment retries");
  expect(browser.address()).toEndWith("/initiatives/payment-retries");
});

test("a setting of an agent is saved for everybody, and the browser says so", async () => {
  const browser = await browse("/agents/settings/hyperagentic.editor");
  await browser.fill(/^Maximum instances/, "5");
  await browser.click("Save");
  await browser.sees("Saved. It applies from the next task on.");
  const settings = await web.useCases.manageRoles.listRoleSettings();
  expect(settings["hyperagentic.editor"]?.shared.max).toBe(5);
});

test("a click has an agent import the tests, and only once", async () => {
  await web.useCases.manageInitiatives.updateInitiative({
    enabledPhases: ["discover", "model", "plan"],
  });
  const browser = await browse("/phases/model");
  await browser.click(/^TestsNobody imported/);
  await browser.click("Import the tests");
  await browser.sees("Sent to an agent");
  await web.useCases.runOperation.runOperation("request-tests-task", {});
  const { signals } = await snapshot();
  expect(signals.flatMap((s) => s.tasks)).toMatchObject([
    { action: "update-tests", phase: "model" },
  ]);
});

test("the screens of the tests lead back level by level", async () => {
  await save("tests", "default", {
    groups: [
      {
        file: "a.test.ts",
        layer: "unit",
        tests: [{ name: "adds", ms: 1 }],
      },
    ],
  });
  const browser = await browse("/views/tests");
  await browser.click("Unit");
  await browser.click(/^a\.test\.ts/);
  await browser.sees("Nothing outside its program");
  await browser.click("Unit tests");
  await browser.sees("What it gives up:");
  await browser.click("All tests");
  await browser.sees("What each layer costs");
});

const DIAGRAM = {
  title: "How a payment works",
  svgSpec: {
    viewBox: { width: 400, height: 200 },
    nodes: [
      { id: "shop", label: "Shop", x: 0, y: 0, width: 100, height: 40 },
      { id: "bank", label: "Bank", x: 200, y: 0, width: 100, height: 40 },
    ],
    edges: [{ id: "asks", from: "shop", to: "bank", label: "asks" }],
  },
};

test("a click on a part of a diagram makes the comment about that part", async () => {
  await save("diagrams", "payment", DIAGRAM);
  const browser = await browse("/views/diagrams");
  await browser.click("Bank");
  await browser.fill(/^Write feedback/, "Which bank?");
  await browser.click("Send now");
  const comment = await firstComment();
  expect(comment.target).toMatchObject({
    kind: "diagram-node",
    id: "payment:bank",
    label: "How a payment works → Bank",
  });
});

test("a diagram in the text of a page is drawn", async () => {
  await web.useCases.savePage.upsertPage({
    slug: PROBLEM,
    phase: "discover",
    title: "Problem",
    summary: "",
    body: "```mermaid\ngraph LR\n  Shop --> Bank\n```",
  });
  const browser = await browse(`/pages/${PROBLEM}`);
  // The source has the names too, but not next to each other.
  await browser.sees("ShopBank");
});

test("a rectangle on the screen makes the comment about what is under it", async () => {
  await save("diagrams", "payment", DIAGRAM);
  const browser = await browse("/views/diagrams");
  await browser.sees("How a payment works");
  const card = '[data-atelier-component="diagram-card"]';
  browser.place(card, { x: 300, y: 100, width: 600, height: 400 });
  browser.place('[data-id="shop"]', { x: 320, y: 200, width: 100, height: 40 });
  browser.place('[data-id="bank"]', { x: 600, y: 200, width: 100, height: 40 });
  await browser.click("Select area");
  const box = { x: 590, y: 190, width: 120, height: 60 };
  await browser.draw("[data-region-overlay]", box);
  await browser.fill(/^Write feedback/, "Which bank?");
  await browser.click("Send now");
  const comment = await firstComment();
  expect(comment.target).toMatchObject({
    kind: "screen-region",
    artifactId: "record:diagrams:payment",
    selector: '[data-id="bank"]',
    region: {
      ...box,
      matchedComponents: ["item:bank", "diagram:payment"],
    },
  });
});

test("archives pages with a reason, and brings them back unless a slug is taken", async () => {
  const before = (await snapshot()).pages;
  for (const { slug } of before)
    await web.useCases.deletePages.deletePages({ pages: [slug] });
  const save = (title: string, more: object = {}) =>
    web.useCases.savePage.upsertPage({
      ...{ slug: title.toLowerCase(), pageType: "note", phase: "discuss" },
      ...{ title, summary: "", body: title, ...more },
    });
  await save("Slow", { phase: "discover", pageType: "problem-brief" });
  await save("Left");
  const pages = async () => (await snapshot()).pages.map((p) => p.slug).sort();

  const browser = await browse("/views/chains");
  await browser.click("Archive Slow");
  await browser.fill("Why do you archive it anyway?", "Nobody needs it");
  await browser.fill("What this iteration was about (optional)", "The start");
  await browser.click("Archive 1 page");
  await until("archived", async () => (await pages()).length === 1);
  const [iteration] = await web.useCases.readContent.listIterations();
  expect(iteration).toMatchObject({
    ...{ summary: "The start" },
    reasons: [{ page: "slow", reason: "Nobody needs it" }],
  });

  await save("Slow");
  const later = await browse(`/iterations/${iteration?.id}`);
  await later.sees("Archived unfinished: Nobody needs it");
  await later.click("Unarchive Slow");
  await later.sees("another page has the same slug now");
  await later.click("Cancel");
  await web.useCases.deletePages.deletePages({ pages: ["slow"] });
  await later.click("Unarchive Slow");
  await later.sees("archived with a reason, which is removed");
  await later.click("Unarchive 1 page");
  await until("back", async () => (await pages()).length === 2);
  expect(await web.useCases.readContent.listIterations()).toEqual([]);
});

test("everything in an iteration comes back at once, and nothing from another one", async () => {
  await problemWith("faster");
  const basis = { kind: "quote", quote: "Later" };
  const archive = (slug: string) =>
    web.useCases.archive.archive({
      ...{ pages: [slug], reasons: { [slug]: "Later" }, basis },
    });
  const { id } = await archive("slow");
  await web.useCases.savePage.upsertPage({
    ...{ slug: "dark", pageType: "problem-brief", phase: "discover" },
    ...{ title: "Dark", summary: "", body: "Text" },
  });
  const other = await archive("dark");

  const browser = await browse(`/iterations/${id}`);
  await browser.click("Unarchive everything");
  await browser.click("Unarchive 2 pages");
  await until("back", async () => (await snapshot()).pages.length > 0);
  const { pages, iterations } = await snapshot();
  expect(pages.map((p) => p.slug).sort()).toEqual(["faster", "slow"]);
  expect(iterations.map((i) => i.id)).toEqual([other.id]);
});

test("a page is only deleted after a list of what goes with it", async () => {
  await problemWith();
  await web.useCases.saveRecord.upsertRecord(
    "decisions",
    { title: "Use a cache", verdict: "Yes", problems: ["slow"] },
    "use-a-cache",
  );
  const browser = await browse("/views/chains");
  await browser.click("Delete Slow");
  await browser.sees("Decision Use a cache");
  await browser.click("Archive instead");
  await browser.sees("Why do you archive it anyway?");
  await browser.click("Cancel");

  await browser.click("Delete Slow");
  await browser.click("Delete 1 page");
  await until("deleted", async () => (await snapshot()).pages.length === 0);
  expect((await snapshot()).records.decisions ?? []).toEqual([]);
});

test("a measure gets its goal and its results in the browser, and keeps what an agent changed meanwhile", async () => {
  await problemWith("faster");
  const measure = async () =>
    (await snapshot()).records.measures?.[0]?.data as
      | { readonly name: string; readonly goal: unknown; readonly results: [] }
      | undefined;
  const browser = await browse("/pages/faster");
  await browser.click("Add a measure");
  await browser.fill("Name", "Speed");
  await browser.click("A text");
  await browser.fill("Goal", "It feels fast");
  await browser.click("Add the measure");
  await until("the measure", measure);
  expect(await measure()).toMatchObject({
    ...{ name: "Speed", goal: { kind: "text", text: "It feels fast" } },
  });

  await browser.click(/^Enter a result/);
  await browser.fill("Result", "Still slow");
  await browser.click("No");
  await browser.click("Save the result");
  await until("the result", async () => (await measure())?.results.length);
  expect((await measure())?.results).toMatchObject([
    { value: "Still slow", met: false },
  ]);

  await browser.click(/^Edit Speed/);
  await browser.fill("Name", "Speed of the list");
  const goal = { kind: "text", text: "Nobody waits" };
  await save("measures", "speed", { page: "faster", name: "Speed", goal });
  await until(
    "the new goal",
    async () => (await browser.valueOf("Goal")) === "Nobody waits",
  );
  await browser.click("Save the measure");
  await until("the name", async () => (await measure())?.name !== "Speed");
  expect(await measure()).toMatchObject({ name: "Speed of the list", goal });
});

test("a click has an agent measure again: one measure, or all that nobody measures yet", async () => {
  await problemWith("faster");
  const goal = { kind: "text", text: "Better" };
  const measure = (id: string, more: object = {}) =>
    save("measures", id, { page: "faster", name: id, goal, ...more });
  const measured = async () =>
    (await snapshot()).signals.flatMap((s) =>
      s.tasks.map((t) => [t.action, t.origin?.id]),
    );
  await measure("speed", { prompt: "Take the time" });
  await measure("size");
  const browser = await browse("/pages/faster");
  await browser.click("Update");
  await until("one task", async () => (await measured()).length);
  expect(await measured()).toEqual([["measure", "speed"]]);

  await measure("size", { prompt: "Weigh it" });
  const later = await browse("/pages/faster");
  await later.click("Update all");
  await until("another task", async () => (await measured()).length > 1);
  expect((await measured()).sort()).toEqual([
    ["measure", "size"],
    ["measure", "speed"],
  ]);
});

test("a whole chain is deleted together, and the page that is open closes", async () => {
  await problemWith("faster");
  const browser = await browse("/pages/faster");
  await browser.click("Delete Faster");
  await browser.click(/^Also delete the other pages/);
  await browser.click("Delete 2 pages");
  await until("deleted", async () => (await snapshot()).pages.length === 0);
  await browser.gone("No measures");
  expect(browser.address()).not.toContain("faster");
});

test("the list of chains saves what a chain needs", async () => {
  await problemWith();
  const browser = await browse("/views/chains");
  await browser.fill("Model for Slow", "yes");
  const chain = async () => (await snapshot()).records.chains?.[0]?.data;
  await until("the model", async () => (await chain())?.needsModel);
  await browser.fill("Impact page for Slow", "no");
  await until("the impact", async () => (await chain())?.needsImpact === false);
  expect(await chain()).toMatchObject({ needsModel: true, needsImpact: false });
});

test("somebody who may not decide archives and deletes nothing that somebody decided", async () => {
  await problemWith();
  await save("decisions", "use-a-cache", {
    ...{ title: "Use a cache", verdict: "Yes", problems: ["slow"] },
    ...{ status: "accepted", approval: { kind: "quote", quote: "Yes" } },
  });
  const allow = ["read", "write"].map((permission) => ({ permission }));
  const writer = await web.invite("Writer", { lists: { allow, block: [] } });
  const browser = await browse("/views/chains", writer.token);
  await browser.click("Delete Slow");
  await browser.sees("only somebody with the permission to decide");
  await browser.click("Cancel");
  expect(await browser.has("Delete Slow")).toBe(true);
  expect(await browser.has("Archive Slow")).toBe(false);
});
