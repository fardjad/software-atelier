/**
 * Opens a web app in Chrome without a window, signs in with a link, and visits its main screens.
 * Only a real browser shows that the built app starts there, and that its styles arrive.
 */

interface Thrown {
  readonly exceptionDetails: {
    readonly text: string;
    readonly exception?: { readonly description?: string };
  };
}

const LIMIT_MS = 30_000;

export async function checkInBrowser({
  link,
  person,
  start,
  screens,
}: {
  /** It works once. */
  readonly link: string;
  /** Whom the link signs in. */
  readonly person: string;
  /** A text on the screen that comes after the sign-in. */
  readonly start: string;
  /** The address of each screen, with a text on it. */
  readonly screens: Readonly<Record<string, string>>;
}): Promise<void> {
  const errors: string[] = [];
  const view = new Bun.WebView({
    width: 1400,
    height: 900,
    // Without `url`, Bun connects to a browser that somebody uses, if it finds one.
    backend: { type: "chrome", url: false },
    console: (type, ...args) => {
      if (type === "error") errors.push(args.map(String).join(" "));
    },
  });
  const sees = async (text: string) => {
    const shown = () =>
      view.evaluate<string>("document.body.innerText.replace(/\\s+/g, ' ')");
    for (const end = Date.now() + LIMIT_MS; Date.now() < end; ) {
      if ((await shown()).includes(text)) return;
      await Bun.sleep(50);
    }
    throw new Error(
      `The browser does not show "${text}", but: ${await shown()}\n${errors.join("\n")}`,
    );
  };
  try {
    await view.navigate("about:blank");
    await view.cdp("Runtime.enable");
    view.addEventListener("Runtime.exceptionThrown", (event) => {
      const { data } = event as unknown as { readonly data: Thrown };
      const { text, exception } = data.exceptionDetails;
      errors.push(exception?.description ?? text);
    });
    await view.navigate(link);
    await sees(`This signs you in as ${person}`);
    await view.click("button.at-btn-primary");
    await sees(start);
    for (const [address, text] of Object.entries(screens)) {
      await view.navigate(new URL(address, link).href);
      await sees(text);
    }
    const color = "getComputedStyle(document.body).backgroundColor";
    if ((await view.evaluate(color)) === "rgba(0, 0, 0, 0)") {
      throw new Error("The page has no styles");
    }
    if (errors.length > 0) throw new Error(errors.join("\n"));
  } finally {
    view.close();
    Bun.WebView.closeAll();
  }
}
