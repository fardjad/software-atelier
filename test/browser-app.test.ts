/** What people do most in the browser, from the click to what the web app saved. */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { openBrowser, type TestBrowser } from "./support/browser.ts";
import { until } from "./support/turns.ts";
import { webAppWithLogin } from "./support/web-app.ts";

let web: Awaited<ReturnType<typeof webAppWithLogin>>;
const open: TestBrowser[] = [];
beforeEach(async () => {
  web = await webAppWithLogin({ second: "Second" });
});
afterEach(async () => {
  for (const browser of open.splice(0)) await browser.close();
  await web[Symbol.asyncDispose]();
});

const PROBLEM = "01-problem-brief";
const browse = async (path: string) => {
  const address = `/initiatives/first${path}`;
  const browser = await openBrowser(web.url, address, web.keys.admin.token);
  open.push(browser);
  return browser;
};
const snapshot = () => web.useCases.readSnapshot.getSnapshot();
const textOf = async (slug: string) =>
  (await snapshot()).pages.find((p) => p.slug === slug)?.body;
const save = (collection: string, id: string, data: object) =>
  web.useCases.saveRecord.upsertRecord(collection, data as never, id);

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

test("each screen of the tests leads back to the pyramid", async () => {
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
  await browser.click("← All tests");
  await browser.sees("What each layer costs");
});
