import { beforeAll, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type {
  BlockRenderProps,
  ClientSnapshot,
  SidebarViewRenderProps,
} from "../src/client.ts";
import { describeLists } from "../src/infrastructure/web-ui/access/PermissionEditor.tsx";
import { ShownOnce } from "../src/infrastructure/web-ui/access/ShownOnce.tsx";
import { AgentActivityBar } from "../src/infrastructure/web-ui/signals/AgentActivityBar.tsx";
import { InboxItem } from "../src/infrastructure/web-ui/signals/InboxItem.tsx";
import {
  CORE_PERMISSIONS,
  READ_AND_COMMENT,
} from "../src/model/access/index.ts";
import type { InboxEntry, Page, Signal } from "../src/model/index.ts";
import { HYPERAGENTIC_CLIENT } from "../src/playbooks/hyperagentic/infrastructure/web-ui/client.tsx";
import { signInBrowser } from "./support/signed-in-browser.ts";

beforeAll(signInBrowser);

function baseSnapshot(overrides: Partial<ClientSnapshot> = {}): ClientSnapshot {
  return {
    initiative: { id: "software-atelier", title: "Software Atelier" },
    pages: [],
    records: {},
    signals: [],
    inbox: [],
    iterations: [],
    agents: { catalog: { roles: [], auto: {} }, running: [], external: [] },
    drift: { nodes: [], edges: [] },
    ...overrides,
  } as unknown as ClientSnapshot;
}

test("QuestionCard shows which option is recommended for single and multi-choice without choosing it", () => {
  const QuestionsView = HYPERAGENTIC_CLIENT.sidebarViews?.find(
    (v) => v.id === "questions",
  )?.render;
  expect(QuestionsView).toBeDefined();
  if (!QuestionsView) return;

  const questions = [
    {
      id: "q-single",
      title: "Pick one",
      kind: "single-choice",
      status: "open",
      phase: "discuss",
      reversalCost: "cheap",
      options: [
        { id: "a", label: "Option A", recommended: true },
        { id: "b", label: "Option B" },
      ],
    },
    {
      id: "q-multi",
      title: "Pick several",
      kind: "multi-choice",
      status: "open",
      phase: "discuss",
      reversalCost: "one-way",
      options: [
        { id: "x", label: "Choice X" },
        { id: "y", label: "Choice Y", recommended: true },
      ],
    },
    {
      id: "q-answered",
      title: "Already answered",
      kind: "single-choice",
      status: "answered",
      phase: "discuss",
      reversalCost: "one-way",
      options: [{ id: "o1", label: "O1" }],
      answer: { selectedOptionIds: ["o1"], freeText: "" },
    },
  ];

  const html = renderToStaticMarkup(
    createElement(QuestionsView, {
      records: questions.map((q) => ({
        id: q.id,
        collection: "questions",
        data: q,
        updatedAt: "",
      })),
      snapshot: baseSnapshot(),
      onReload: () => {},
      onNavigatePage: () => {},
    } as unknown as SidebarViewRenderProps),
  );

  // Heading for unanswered questions stays "Open questions (2)"
  expect(html).toContain("Open questions (2)");
  // Both single-choice and multi-choice show Recommended
  expect(html.match(/Recommended/g)).toHaveLength(2);
  // Neither radio nor checkbox is pre-selected
  expect(html).not.toContain('checked=""');
  expect(html).not.toContain("checked ");
  // Answered one-way question says One-way door, not bare One-way
  expect(html).toContain("One-way door");
});

test("InboxItem, AgentActivityBar, and PlanBlock label waiting work as Needs you", () => {
  const waitingTask = {
    id: "t1",
    action: "execute-plan",
    status: "waiting",
    message: "Need choice",
    waitsFor: { collection: "questions", id: "q1" },
  };
  const waitingTask2 = {
    id: "t2",
    action: "execute-plan",
    status: "waiting",
    message: "Need choice 2",
    waitsFor: { collection: "questions", id: "q2" },
  };
  const activeSignal = {
    id: "sig-1",
    status: "claimed",
    createdAt: new Date().toISOString(),
    signalTarget: "workspace",
    tasks: [waitingTask, waitingTask2],
  } as unknown as Signal;

  const item = {
    id: "inbox-1",
    signalId: "sig-1",
    taskIds: ["t1"],
    summary: "Needs a decision",
    read: false,
    createdAt: new Date().toISOString(),
    awaits: [{ collection: "questions", id: "q1" }],
  } as unknown as InboxEntry;

  const snap = baseSnapshot({
    signals: [activeSignal],
    inbox: [item],
    records: {
      questions: [
        {
          id: "q1",
          collection: "questions",
          data: { id: "q1", title: "Q1", status: "open" },
          updatedAt: "",
        },
        {
          id: "q2",
          collection: "questions",
          data: { id: "q2", title: "Q2", status: "open" },
          updatedAt: "",
        },
      ],
    },
  });

  const inboxHtml = renderToStaticMarkup(
    createElement(InboxItem, {
      item,
      snapshot: snap,
      readOnly: false,
      onOpenView: () => {},
      onOpenPage: () => {},
      onRemove: () => {},
      onChanged: () => {},
    }),
  );
  expect(inboxHtml).toContain("Needs you");
  expect(inboxHtml).not.toContain("Waiting for you");

  const barHtml = renderToStaticMarkup(
    createElement(AgentActivityBar, {
      activeSignals: [activeSignal],
      latestDone: null,
      snapshot: snap,
      onOpenView: () => {},
    }),
  );
  expect(barHtml).toContain("2 needs you");
  expect(barHtml).not.toContain("waiting for you");

  const PlanBlock = HYPERAGENTIC_CLIENT.blocks?.["executable-plan-spec"];
  expect(PlanBlock).toBeDefined();
  if (!PlanBlock) return;
  const page: Page = {
    slug: "plan-page",
    phase: "plan",
    pageType: "executable-plan",
    order: 1,
    title: "Plan",
    summary: "",
    body: "",
    updatedAt: "",
  };
  const planHtml = renderToStaticMarkup(
    createElement(PlanBlock, {
      page,
      snapshot: baseSnapshot({
        pages: [page],
        records: {
          plan: [
            {
              id: "default",
              collection: "plan",
              data: {
                title: "Plan",
                intent: "",
                constraints: [],
                invariants: [],
                checks: [],
                steps: [
                  {
                    id: "s1",
                    title: "Step 1",
                    description: "",
                    status: "waiting",
                  },
                ],
              },
              updatedAt: "",
            },
          ],
        },
      }),
      onReload: () => {},
    } as unknown as BlockRenderProps),
  );
  expect(planHtml).toContain("Needs you");
  expect(planHtml).toContain("1 needs you");
  expect(planHtml).not.toContain("Waiting for you");
  expect(planHtml).not.toContain("waiting for you");
});

test("what somebody may do names what is blocked", () => {
  const lists = {
    allow: [{ set: READ_AND_COMMENT }],
    block: ["comment", "write"],
  };
  expect(describeLists(CORE_PERMISSIONS, lists)).toBe(
    "Read and comment, but not: Write comments and replies",
  );
});

test("a link that only opens on this machine says so", () => {
  const shown = (link: string) =>
    renderToStaticMarkup(
      createElement(ShownOnce, { issued: { link }, onClose: () => {} }),
    );
  expect(shown("http://localhost:4173/#token=a")).toContain(
    "only on the machine where Atelier runs",
  );
  expect(shown("https://atelier.test/#token=a")).not.toContain(
    "only on the machine",
  );
});
