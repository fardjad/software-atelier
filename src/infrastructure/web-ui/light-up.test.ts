import { expect, test } from "bun:test";
import { Window } from "happy-dom";
import { updateAndCompare } from "./light-up.ts";

/** What lights up when one state of a screen becomes the next, as the first words of each part. */
function litBetween(before: string, change: (root: HTMLElement) => void) {
  const { document } = new Window();
  const root = document.createElement("div") as unknown as HTMLElement;
  root.innerHTML = before;
  const lit = updateAndCompare(root, () => change(root));
  return lit.map((el) => `${el.tagName}: ${el.textContent}`);
}

test("only the paragraph that changed lights up, and not what is around it", () => {
  const before =
    "<a>Skip</a><main>Title<p>Agents <b>read</b> it.</p><p>Same.</p></main>";
  expect(
    litBetween(before, (root) => {
      const word = root.querySelector("b");
      if (word) word.textContent = "write";
    }),
  ).toEqual(["P: Agents write it."]);
});

test("a new card lights up as one, and what it moves does not", () => {
  const before = "<ul><li><h3>One</h3><p>1</p></li></ul>";
  expect(
    litBetween(before, (root) => {
      root.innerHTML = `<ul><li><h3>Two</h3><p>2</p></li><li><h3>One</h3><p>1</p></li></ul>`;
    }),
  ).toEqual(["LI: Two2"]);
  // React writes the next text into the same elements.
  expect(
    litBetween("<p>a</p><p>b</p>", (root) => {
      const [first, second] = root.querySelectorAll("p");
      if (!first || !second) return;
      first.textContent = "new";
      second.textContent = "a";
      const last = root.ownerDocument.createElement("p");
      last.textContent = "b";
      root.append(last);
    }),
  ).toEqual(["P: new"]);
});

test("what goes away, what somebody types, and what is quiet does not light up", () => {
  const before = `<p>Gone</p><textarea>a</textarea><div data-atelier-quiet><p>3s</p></div>`;
  expect(
    litBetween(before, (root) => {
      root.innerHTML = `<textarea>ab</textarea><div data-atelier-quiet><p>4s</p></div>`;
    }),
  ).toEqual([]);
});
