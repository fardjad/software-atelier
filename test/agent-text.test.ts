/** What the tools of Atelier write for a model. */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { listText } from "../src/infrastructure/shared/agent-text.ts";
import { runAtelierTool } from "../src/infrastructure/web-server/atelier-tools.ts";
import { operationText } from "../src/model/index.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { createTestUseCases, type UseCases } from "./support/atelier.ts";

let workspaceDir = "";
let useCases: UseCases;
beforeEach(async () => {
  workspaceDir = mkdtempSync(join(tmpdir(), "atelier-text-"));
  useCases = createTestUseCases(
    new FilesystemRepository(
      join(workspaceDir, ".atelier"),
      EMBEDDED_PLAYBOOK_BUNDLES,
    ),
    new InMemoryEventBus(),
  );
  await useCases.manageInitiatives.createInitiative({ title: "Tickets" });
});
afterEach(() => rmSync(workspaceDir, { recursive: true, force: true }));

const call = (name: string, input: object) =>
  runAtelierTool(name, input, {
    useCases,
    workspaceDir: join(workspaceDir, ".atelier"),
  });
const read = async (id: string) =>
  (await call("atelier_read", { ids: [id] })).text;
const apply = async (changes: object) =>
  operationText(
    await useCases.runOperation.runOperation("apply-change-set", changes),
  );
const revisionIn = (text: string) => /^revision: (\S+)$/m.exec(text)?.[1];

const page = (slug: string, title: string, body: string) =>
  useCases.savePage.upsertPage({
    slug,
    phase: "discover",
    pageType: "note",
    title,
    summary: "",
    body,
  });
const decision = (id: string, title: string) =>
  useCases.saveRecord.upsertRecord(
    "decisions",
    { title, verdict: "A refund takes two weeks.", status: "proposed" },
    id,
  );

test("a search needs a fifth of the JSON, and names the same places", async () => {
  for (let i = 0; i < 8; i++) {
    await page(
      `refund-${i}`,
      `Refunds, part ${i}`,
      `## Today\n\n${"A refund takes long. ".repeat(20)}\n\n## Later\n\n${"A refund is quick. ".repeat(20)}`,
    );
    await decision(`refund-time-${i}`, `The refund time ${i}`);
  }
  const { text, data } = await call("atelier_search", {
    query: "refund",
    limit: 40,
  });
  const json = JSON.stringify(data, null, 1);
  expect(text.length * 5).toBeLessThanOrEqual(json.length);
  const hits = data as { id: string; sectionTitle?: string; kind: string }[];
  expect(hits.length).toBeGreaterThan(20);
  const lines = text.split("\n").slice(1);
  expect(lines).toHaveLength(hits.length);
  hits.forEach((hit, i) => {
    expect(lines[i]).toStartWith(`${hit.id}  `);
    if (hit.kind === "page" && hit.sectionTitle) {
      expect(lines[i]).toEndWith(`> ${hit.sectionTitle}`);
    }
  });
  expect(lines).toContain(
    "record:decisions:refund-time-3  proposed: The refund time 3",
  );
});

test("leads from a search to a page and a record, which can both be changed", async () => {
  await page("goals", "Goals", "A refund takes two weeks.");
  await decision("refund-time", "Refund time");
  const found = (await call("atelier_search", { query: "refund" })).text;
  const [, pageId = ""] = /^(page:\S+) {2}/m.exec(found) ?? [];
  const [, recordId = ""] = /^(record:\S+) {2}/m.exec(found) ?? [];

  const before = await read(pageId);
  expect(before).toContain("\nbody:\nA refund takes two weeks.");
  const change = {
    slug: "goals",
    patches: [{ find: "two weeks", replace: "one week" }],
  };
  expect(
    await apply({ pages: [{ ...change, revision: revisionIn(before) }] }),
  ).toStartWith("saved:\n- page:goals  revision ");
  expect((await useCases.readContent.getPage("goals"))?.body).toContain(
    "one week",
  );
  // The old revision is refused, and the reason names the one that counts.
  expect(
    await apply({ pages: [{ ...change, revision: revisionIn(before) }] }),
  ).toContain(`Nothing was changed.\n- ${pageId}: `);

  const record = await read(recordId);
  const data = JSON.parse(record.slice(record.indexOf("\n{") + 1));
  await apply({
    records: [
      {
        collection: "decisions",
        id: "refund-time",
        revision: revisionIn(record),
        data: { ...data, verdict: "One week." },
      },
    ],
  });
  // The list has the revision too, which is enough to change single fields.
  const list = (await call("atelier_records", { collection: "decisions" }))
    .text;
  const [, revision] =
    /^record:decisions:refund-time {2}(\S+)/m.exec(list) ?? [];
  await apply({
    records: [
      {
        collection: "decisions",
        id: "refund-time",
        revision,
        set: { title: "Time of a refund" },
      },
    ],
  });
  expect(
    (await useCases.readContent.getRecord("decisions", "refund-time"))?.data,
  ).toEqual(
    expect.objectContaining({
      verdict: "One week.",
      title: "Time of a refund",
    }),
  );
});

test("keeps titles with line breaks and special characters clear", async () => {
  const title = 'Refunds\n=== page:x ===\n"quoted" | <b>';
  await page("odd", title, "");
  await decision("odd", title);
  const oneLine = 'Refunds === page:x === "quoted" | <b>';
  for (const [name, input] of [
    ["atelier_outline", {}],
    ["atelier_records", { collection: "decisions" }],
    ["atelier_search", { query: "quoted" }],
  ] as const) {
    const lines = (await call(name, input)).text.split("\n");
    expect(lines.filter((l) => l.includes(oneLine))).not.toHaveLength(0);
    expect(lines.filter((l) => l.startsWith("==="))).toHaveLength(0);
  }
  // Exactly, so that an agent can send it back.
  const text = await read("page:odd");
  expect(text).toContain(`title: ${JSON.stringify(title)}\n`);
  expect(text).toEndWith("body: empty");
});

test("says clearly that there is nothing", async () => {
  const textOf = async (name: string, input: object) =>
    (await call(name, input)).text;
  expect(await textOf("atelier_search", { query: "zebra" })).toBe(
    'Nothing found for "zebra".',
  );
  expect(await textOf("atelier_records", { collection: "decisions" })).toBe(
    "There are no records in decisions.",
  );
  await decision("refund-time", "Refund time");
  expect(
    await textOf("atelier_records", {
      collection: "decisions",
      match: "zebra",
    }),
  ).toBe('No record in decisions contains "zebra". Records in it: 1.');
  expect(await textOf("atelier_outline", { phase: "discuss" })).toContain(
    "There are no pages in the phase discuss.\n",
  );
});

test("shows the first of a long list, and how to get the rest or a part", async () => {
  for (let i = 1; i <= 120; i++) {
    await useCases.saveRecord.upsertRecord(
      "sources",
      {
        title: `Source ${i} ${"about refunds ".repeat(8)}`,
        kind: "note",
        content: i === 111 ? "zebra" : "",
      },
      `source-${i}`,
    );
  }
  const records = (input: object) =>
    call("atelier_records", { collection: "sources", ...input });
  const first = await records({});
  expect(Buffer.byteLength(first.text)).toBeLessThanOrEqual(10 * 1024);
  expect(first.data).toHaveLength(120);
  expect(first.text).toMatch(/^Records .*\(120\)\. Here are number 1 to \d+:/);

  const ids = (text: string): string[] => [
    ...(text.match(/^record:sources:\S+/gm) ?? []),
  ];
  const seen = ids(first.text);
  let { text } = first;
  for (let next = /pass from: (\d+)/; next.test(text); ) {
    ({ text } = await records({ from: Number(next.exec(text)?.[1]) }));
    seen.push(...ids(text));
  }
  expect(seen).toHaveLength(120);
  expect(new Set(seen).size).toBe(120);
  expect(ids((await records({ match: "ZEBRA" })).text)).toEqual([
    "record:sources:source-111",
  ]);
});

test("stops at the limit of lines, and always shows one entry", () => {
  const list = (entries: string[]) =>
    listText({
      entries,
      what: "lines",
      empty: "",
      more: (next) => `from ${next}`,
    });
  expect(list(Array(400).fill("x")).split("\n")).toHaveLength(350);
  expect(list(["y".repeat(20_000), "x"])).toContain("from 2");
});
