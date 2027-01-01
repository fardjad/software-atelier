import { expect, test } from "bun:test";
import { Window } from "happy-dom";
import { markQuote } from "./comment-places.ts";

test("a quote is marked in all elements that it goes through", () => {
  const { document } = new Window();
  const page = document.createElement("article");
  page.innerHTML =
    "<p>Run <code>atelier drift</code> now.</p><button>Run</button>";
  const mark = (quote: string) =>
    markQuote(
      page as unknown as Element,
      { quote },
      () => document.createElement("mark") as unknown as HTMLElement,
    );

  expect(mark("Run atelier drift now")).toBe(true);
  expect(page.innerHTML).toBe(
    "<p><mark>Run </mark><code><mark>atelier drift</mark></code><mark> now</mark>.</p><button>Run</button>",
  );
  expect(mark("Run atelier outline")).toBe(false);
});
