/**
 * What only a browser with a layout can show: what stays in place while content changes, where a
 * link leads to, and how new code takes over from the code that is running.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildClient } from "../../src/infrastructure/adapters/build-client.ts";
import { openChrome } from "../support/chrome.ts";
import { serverWithLogin } from "../support/server.ts";

const LIMIT_MS = 10_000;

let clientDir: string;
let web: Awaited<ReturnType<typeof serverWithLogin>>;
let view: Bun.WebView;

const diagram = (name: string) =>
  `\`\`\`mermaid\nflowchart TD\n  ${name}1 --> ${name}2 --> ${name}3\n\`\`\``;
const text = (word: string, paragraphs: number) =>
  Array.from({ length: paragraphs }, (_, i) =>
    `${word} ${i}. `.repeat(60),
  ).join("\n\n");
const save = (slug: string, body: string) =>
  web.json(web.keys.admin, "POST", "/api/initiatives/first/pages", {
    slug,
    phase: "discover",
    title: slug,
    summary: "",
    body,
  });
const report = (more = "") =>
  `${diagram("A")}\n\n${diagram("B")}\n\n## Why\n\n${text("why", 9)}\n\n## What we measured\n\n${text("what", 9)}${more}`;

const js = <T>(code: string) => view.evaluate<T>(code);
async function until(code: string): Promise<void> {
  for (const end = Date.now() + LIMIT_MS; Date.now() < end; ) {
    if (await js(code)) return;
    await Bun.sleep(20);
  }
  throw new Error(
    `It did not happen: ${code}. ${await js("document.body.innerText")}`,
  );
}
const DIAGRAMS = `document.querySelectorAll("main svg[id^=diagram]").length === 2`;
/** How far the element is below the top of the main part. */
const distanceOf = (id: string) =>
  js<number>(
    `document.getElementById("${id}").getBoundingClientRect().top - document.querySelector("main").getBoundingClientRect().top`,
  );
const scrolled = () => js<number>(`document.querySelector("main").scrollTop`);
const address = () => js<string>("location.pathname + location.hash");

beforeAll(async () => {
  clientDir = await mkdtemp(join(tmpdir(), "atelier-client-"));
  await buildClient({ outDir: clientDir, production: true });
  web = await serverWithLogin({ clientDir });
  await save("report", report());
  await save("other", text("other", 20));
  view = await openChrome();
  await view.navigate(new URL("/robots.txt", web.url).href);
  const html = await (await fetch(web.url)).text();
  const name = `atelier-key:${/data-sign-in="([^"]+)"/.exec(html)?.[1]}`;
  await js(
    `localStorage.setItem(${JSON.stringify(name)}, ${JSON.stringify(web.keys.admin.token)})`,
  );
});
afterAll(async () => {
  view?.close();
  Bun.WebView.closeAll();
  await web?.[Symbol.asyncDispose]();
  await rm(clientDir, { recursive: true, force: true });
});

test("a link leads to its heading, also below diagrams, and Back to where somebody was", async () => {
  const link = "/initiatives/first/pages/report#what-we-measured";
  await view.navigate(new URL(link, web.url).href);
  await until(DIAGRAMS);
  // The diagrams push the heading down after the first scroll.
  await until(
    `Math.abs(document.getElementById("what-we-measured").getBoundingClientRect().top - document.querySelector("main").getBoundingClientRect().top) < 20`,
  );
  await js(`document.querySelector("#why .at-heading-link").click()`);
  await until(`location.hash === "#why"`);
  expect(await distanceOf("why")).toBeWithin(0, 20);

  const before = await scrolled();
  await js(
    `document.querySelector('[data-atelier-outline="page:other"]').click()`,
  );
  await until(`location.pathname.endsWith("/other")`);
  expect(await scrolled()).toBe(0);
  await js("history.back()");
  await until(`location.pathname.endsWith("/report")`);
  await until(`document.querySelector("main").scrollTop === ${before}`);
});

test("a change replaces only its paragraph, which lights up", async () => {
  await js(`(() => {
    window.diagrams = [...document.querySelectorAll("main svg[id^=diagram]")];
    window.lit = [];
    const { animate } = Element.prototype;
    Element.prototype.animate = function (...how) {
      window.lit.push(this.textContent);
      return animate.apply(this, how);
    };
  })()`);
  // After Back, the UI holds its place until somebody scrolls, which a script alone does not say.
  await js(`window.dispatchEvent(new WheelEvent("wheel"))`);
  await js(`document.querySelector("main").scrollTop = 1e6`);
  await save("report", report("\n\nAn agent added this."));
  await until(`window.lit.includes("An agent added this.")`);
  expect(await js<string>("JSON.stringify(window.lit)")).toBe(
    JSON.stringify(["An agent added this."]),
  );
  expect(await js<boolean>("window.diagrams.every((d) => d.isConnected)")).toBe(
    true,
  );
});

test("new code waits while somebody writes, and then takes over without a gap", async () => {
  await js(`(() => {
    window.isSamePage = true;
    window.oldMain = document.querySelector("main");
    window.oldMain.scrollTop = 500;
    window.gaps = 0;
    const look = () => {
      const main = document.querySelector("main");
      if (main?.scrollTop !== 500 || !(${DIAGRAMS})) window.gaps++;
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
    document.querySelector("aside textarea").focus();
  })()`);
  await view.type("Half a comment");
  const where = await address();
  const clientVersion = { code: "new", styles: "new", extensions: "" };
  web.events.publish({ type: "client-changed", clientVersion });
  await until(
    `document.querySelector('link[rel="stylesheet"]').href.endsWith("v=new")`,
  );
  await until(`"__ATELIER_PREDECESSOR__" in window`);
  expect(await js<boolean>("window.oldMain.isConnected")).toBe(true);

  await js("document.activeElement.blur()");
  await until("!window.oldMain.isConnected");
  expect(await js<number>("window.gaps")).toBe(0);
  expect(await js<boolean>("window.isSamePage")).toBe(true);
  expect(await address()).toBe(where);
  expect(
    await js<string>(`document.querySelector("aside textarea").value`),
  ).toBe("Half a comment");
  // The new code listens to the server as well.
  await save("report", report("\n\nAfter the update."));
  await until(
    `document.querySelector("main").textContent.includes("After the update.")`,
  );
});

test("the shortcut opens the search, and the next keys go into its field", async () => {
  const field = `document.querySelector('[role="dialog"] input')`;
  for (const before of ["nothing", "a click on the page"]) {
    await view.navigate(
      new URL("/initiatives/first/pages/other", web.url).href,
    );
    await until(
      `document.querySelector("main")?.textContent.includes("other")`,
    );
    if (before !== "nothing") await view.click("main p");
    await view.press("k", { modifiers: ["Control"] });
    await until(`document.activeElement === ${field}`);
    await view.type("report");
    await until(`${field}.value === "report"`);
    // The magnifier takes no focus itself.
    await view.click('[role="dialog"] svg');
    await view.press("Escape");
    await until(`!${field}`);
  }
});

test("no key gets lost while somebody types fast", async () => {
  // An earlier test left a draft.
  await js("sessionStorage.clear()");
  await view.navigate(new URL("/initiatives/first/pages/other", web.url).href);
  const field = `document.querySelector("aside textarea")`;
  await until(`${field} !== null`);
  await js(`${field}.focus()`);
  // React gives up after 50 changes of the state in a row, so this has to be longer.
  const typed = "0123456789".repeat(15);
  for (const text of typed) {
    await view.cdp("Input.dispatchKeyEvent", { type: "char", text });
  }
  expect(await js<string>(`${field}.value`)).toBe(typed);
});
