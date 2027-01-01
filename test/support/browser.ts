/**
 * A browser for tests. It draws the real page of a server that runs in this process, and a test
 * uses it as a person does: it reads, clicks, and types. It builds and loads no browser code. What
 * modules remember stays from one page to the next, which a real browser forgets.
 */
import { Window } from "happy-dom";
import { createElement } from "react";
import { openSession } from "../../src/infrastructure/web-ui/access/session.ts";
import { registerPlaybookClient } from "../../src/infrastructure/web-ui/extending/block-registry.ts";
import { Page } from "../../src/infrastructure/web-ui/Page.tsx";
import { HYPERAGENTIC_CLIENT } from "../../src/playbooks/hyperagentic/infrastructure/web-ui/client.tsx";
import { PLAYBOOK_ID } from "../../src/playbooks/hyperagentic/model/decisions/id.ts";
import { aMoment, until } from "./turns.ts";

// As the built UI does.
registerPlaybookClient(
  { id: PLAYBOOK_ID, playbookId: PLAYBOOK_ID },
  HYPERAGENTIC_CLIENT,
);

/** What browser code expects to find besides `window`. */
const GLOBALS = [
  "document",
  "CSS",
  "location",
  "history",
  "navigator",
  "localStorage",
  "sessionStorage",
  "Node",
  "Element",
  "HTMLElement",
  "SVGElement",
  "MutationObserver",
  "ResizeObserver",
  "IntersectionObserver",
  "KeyboardEvent",
  "PopStateEvent",
  "DOMParser",
  "getComputedStyle",
  "requestAnimationFrame",
  "cancelAnimationFrame",
] as const;

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type TestBrowser = Awaited<ReturnType<typeof openBrowser>>;

/**
 * Opens an address of a server, signed in with a key if there is one. Close it before the server
 * .
 */
export async function openBrowser(web: URL, path = "/", key?: string) {
  const address = new URL(path, web);
  const page = new Window({
    url: address.href,
    width: 1400,
    height: 900,
    settings: {
      disableCSSFileLoading: true,
      disableJavaScriptFileLoading: true,
      navigation: { disableMainFrameNavigation: true },
    },
  });
  const { document } = page;
  const network = globalThis.fetch;
  const undo = install(page, address);
  // It looks for a page when it is loaded, so it is loaded only now.
  const { createRoot } = await import("react-dom/client");

  let root: ReturnType<typeof createRoot> | null = null;
  let isClosed = false;
  /** What a browser does for a new page, and for one that loads again. */
  async function load(): Promise<void> {
    root?.unmount();
    const html = await (await network(new URL(page.location.href))).text();
    const { body } = new page.DOMParser().parseFromString(html, "text/html");
    for (const { name, value } of body.attributes) {
      document.body.setAttribute(name, value ?? "");
    }
    if (key && !root) {
      const name = `atelier-key:${document.body.dataset.signIn}`;
      page.localStorage.setItem(name, key);
    }
    document.body.innerHTML = '<div id="root"></div>';
    Reflect.set(page, "fetch", (call: Request | string | URL) =>
      // A browser says which page asks.
      network(call, { headers: withOrigin(call, address.origin) }),
    );
    await openSession();
    if (isClosed) return;
    root = createRoot(document.getElementById("root") as never);
    root.render(createElement(Page));
  }
  Object.defineProperty(page.location, "reload", {
    value: () => void load(),
    configurable: true,
  });
  // happy-dom forgets that a computer cannot write 0.05 exactly, and refuses such a form.
  Object.defineProperty(page.ValidityState.prototype, "stepMismatch", {
    get(this: { readonly element: HTMLInputElement }) {
      const { type, value, step, min } = this.element;
      if (type !== "number" || value === "" || step === "any") return false;
      const steps = (Number(value) - Number(min)) / (Number(step) || 1);
      return Math.abs(steps - Math.round(steps)) > 1e-6;
    },
  });
  // Chrome answers with a promise, which an effect of React must not return.
  page.Element.prototype.scrollIntoView = (async () => {}) as never;
  let copied = "";
  Object.defineProperty(page.navigator, "clipboard", {
    value: {
      writeText: async (next: string) => {
        copied = next;
      },
    },
  });
  await load();

  const text = () =>
    (document.body.textContent ?? "").replace(/\s+/g, " ").trim();
  const orSay = async <T>(what: string, check: () => T) => {
    try {
      return await until(what, check);
    } catch (err) {
      throw new Error(`${(err as Error).message}. The page says: ${text()}`);
    }
  };
  /** What a screen reader calls it. */
  const nameOf = (el: HTMLInputElement): string =>
    (
      el.getAttribute("aria-label") ||
      el.labels?.[0]?.textContent ||
      el.placeholder ||
      (/^(textarea|select)$/i.test(el.tagName) ? "" : el.textContent)
    )
      .replace(/\s+/g, " ")
      .trim();
  /** The newest dialog, because what is below it cannot be clicked. */
  const top = () =>
    [...document.querySelectorAll('dialog[open], [role="dialog"]')].at(-1) ??
    document.body;
  const named = (kinds: string, name: string | RegExp) =>
    [...top().querySelectorAll(kinds)].filter((el) => {
      const own = nameOf(el as unknown as HTMLInputElement);
      return typeof name === "string" ? own === name : name.test(own);
    });
  const find = async (kinds: string, name: string | RegExp) => {
    const found = await orSay(`"${name}"`, () => {
      const found = named(kinds, name);
      if (found.length > 1) throw new Error(`"${name}" is there twice.`);
      const [el] = found as unknown as (HTMLElement & { disabled?: boolean })[];
      return el && !el.disabled ? el : undefined;
    });
    // React listens only a moment after it drew something, and nobody clicks that fast.
    await aMoment();
    return found;
  };

  const CLICKED =
    'button, a, summary, [role="button"], input[type="checkbox"], input[type="radio"]';

  return {
    /** Whether something with this name can be clicked now. */
    has: async (name: string | RegExp): Promise<boolean> => {
      await aMoment();
      return named(CLICKED, name).length > 0;
    },
    /** Everything that somebody can read, also what is folded. */
    text,
    /** Waits until something is there to read. */
    sees: (what: string) => orSay(`"${what}"`, () => text().includes(what)),
    /** Waits until it is not there any more. */
    gone: (what: string) => orSay(`no "${what}"`, () => !text().includes(what)),
    /** Clicks what has this name: a button, a link, or a choice. */
    click: async (name: string | RegExp): Promise<void> => {
      // A part of a drawing has no `click()`.
      (await find(CLICKED, name)).dispatchEvent(
        new page.MouseEvent("click", {
          bubbles: true,
          cancelable: true,
        }) as unknown as Event,
      );
    },
    /** Says where an element is, because this browser does not place anything on a screen. */
    place: (selector: string, box: Box): void => {
      const el = document.querySelector(selector);
      if (!el) throw new Error(`There is no ${selector}.`);
      el.getBoundingClientRect = () =>
        new page.DOMRect(box.x, box.y, box.width, box.height);
    },
    /** Draws a rectangle with the mouse, on what covers the screen. */
    draw: async (selector: string, box: Box): Promise<void> => {
      const el = await orSay(selector, () => document.querySelector(selector));
      await aMoment();
      el.setPointerCapture = () => {};
      const send = (type: string, clientX: number, clientY: number) =>
        el.dispatchEvent(
          new page.PointerEvent(type, { bubbles: true, clientX, clientY }),
        );
      send("pointerdown", box.x, box.y);
      await aMoment();
      send("pointermove", box.x + box.width, box.y + box.height);
      await aMoment();
      send("pointerup", box.x + box.width, box.y + box.height);
    },
    /** Presses keys in the field with this label, for what reads keys and not the field. */
    press: async (label: string | RegExp, keys: string): Promise<void> => {
      const field = await find("input, textarea", label);
      for (const key of keys) {
        for (const type of ["keydown", "keypress", "keyup"]) {
          const code = key === "\r" ? 13 : key.charCodeAt(0);
          field.dispatchEvent(
            new page.KeyboardEvent(type, {
              key: key === "\r" ? "Enter" : key,
              keyCode:
                type === "keypress" ? code : key.toUpperCase().charCodeAt(0),
              charCode: type === "keypress" ? code : 0,
              bubbles: true,
              cancelable: true,
            } as never) as unknown as Event,
          );
        }
      }
    },
    /** Types into the field with this label, or chooses in it. */
    fill: async (label: string | RegExp, value: string): Promise<void> => {
      const field = await find("input, textarea, select", label);
      // React notices only what it did not set itself.
      const own = Object.getPrototypeOf(field) as object;
      Object.getOwnPropertyDescriptor(own, "value")?.set?.call(field, value);
      const event = field.tagName === "SELECT" ? "change" : "input";
      field.dispatchEvent(
        new page.Event(event, { bubbles: true }) as unknown as Event,
      );
    },
    /** What is chosen or typed in the field with this label. */
    valueOf: async (label: string | RegExp): Promise<string | boolean> => {
      const field = (await find(
        "input, textarea, select",
        label,
      )) as HTMLInputElement;
      return ["checkbox", "radio"].includes(field.type)
        ? field.checked
        : field.value;
    },
    /** What a button for copying put into the clipboard. */
    copied: () => copied,
    address: () => page.location.href,
    close: async (): Promise<void> => {
      isClosed = true;
      root?.unmount();
      // React does the rest of its work later, and needs the page for it.
      await aMoment();
      undo();
      await page.happyDOM.close();
    },
  };
}

function withOrigin(call: Request | string | URL, origin: string): Headers {
  const headers = new Headers(call instanceof Request ? call.headers : {});
  headers.set("Origin", origin);
  return headers;
}

/** Makes the page the one of this process. Returns how to put everything back. */
function install(page: Window, address: URL): () => void {
  const before = new Map<string, PropertyDescriptor | undefined>();
  const set = (name: string, property: PropertyDescriptor) => {
    before.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {
      ...property,
      configurable: true,
    });
  };
  set("window", { value: page, writable: true });
  for (const name of GLOBALS) {
    set(name, { value: Reflect.get(page, name), writable: true });
  }
  set("fetch", { get: () => Reflect.get(page, "fetch") });
  const { Request } = globalThis;
  set("Request", {
    value: class extends Request {
      constructor(input: RequestInfo | URL, init?: RequestInit) {
        super(
          typeof input === "string" ? new URL(input, address).href : input,
          init,
        );
      }
    },
    writable: true,
  });
  return () => {
    for (const [name, property] of before) {
      Reflect.deleteProperty(globalThis, name);
      if (property) Object.defineProperty(globalThis, name, property);
    }
  };
}
