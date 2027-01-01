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

  const undo = mark("Run atelier drift now");
  expect(page.innerHTML).toBe(
    "<p><mark>Run </mark><code><mark>atelier drift</mark></code><mark> now</mark>.</p><button>Run</button>",
  );
  expect(mark("Run atelier outline")).toBeNull();
  const undoSecond = mark("drift");
  undoSecond?.();
  undo?.();
  expect(page.innerHTML).toBe(
    "<p>Run <code>atelier drift</code> now.</p><button>Run</button>",
  );
});

test("a mark goes away without touching a text that changed since", () => {
  const { document } = new Window();
  const page = document.createElement("p");
  page.textContent = "Agents read the plan first.";
  const own = page.firstChild as unknown as Text;
  const undo = markQuote(
    page as unknown as Element,
    { quote: "read the plan" },
    () => document.createElement("mark") as unknown as HTMLElement,
  );
  // As React does it.
  own.data = "Agents write the plan first.";
  undo?.();
  expect(page.innerHTML).toBe("Agents write the plan first.");
});
