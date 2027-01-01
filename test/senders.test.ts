/** Who sent work, who said something, and what both still count for later. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { IssuedKey } from "../src/application/access/index.ts";
import {
  type ActorRef,
  type Comment,
  EVERYTHING,
  externalAgentIdOf,
  type KeyKind,
  type Signal,
  type Task,
} from "../src/model/index.ts";
import { signInAsYou, swap, testMachine } from "./support/access.ts";
import { moveTime } from "./support/clock.ts";
import { webAppWithLogin } from "./support/web-app.ts";
import { savedFile } from "./support/workspace.ts";

const only = (...names: string[]) => ({
  lists: { allow: names.map((permission) => ({ permission })), block: [] },
});
const everythingBut = (...names: string[]) => ({
  lists: {
    allow: "everything" as const,
    block: names.map((permission) => permission),
  },
});
const actorOf = ({ key }: IssuedKey, kind: KeyKind = key.kind): ActorRef => ({
  actorId: key.person,
  name: "Somebody",
  kind,
  keyId: key.id,
});

describe("what somebody did earlier counts", () => {
  const setup = async () => {
    const machine = await testMachine();
    const access = await machine.open();
    const you = await signInAsYou(access);
    const limits = only("read", "comment", "decide", "send-work");
    const ann = await swap(
      access,
      await access.managePeople.invite(you.key.id, { name: "Ann" }, limits),
    );
    const counts = async (actor: ActorRef) => {
      const may = await access.checkActors.whoStillMay("decide", "shop-1000");
      const both = [
        await access.checkActors.stillMay(actor, "send-work", "shop-1000"),
        may(actor),
      ];
      expect(both[0]).toBe(both[1]);
      return both[0];
    };
    return { machine, access, you, ann, counts };
  };

  test("after a key ran out, was logged out, or was replaced", async () => {
    const { machine, access, you, ann, counts } = await setup();
    await using _ = machine;
    const again = await access.signIn.swap({
      code: await access.manageKeys.makeLink(ann.key.id),
      browser: "Firefox",
      address: "http://localhost:4173",
      replaces: ann.key.id,
    });
    expect(await access.authorize.identify(ann.token)).toBeNull();
    expect(await counts(actorOf(ann))).toBe(true);
    await access.manageKeys.logout(again.key.id);
    expect(await access.authorize.identify(again.token)).toBeNull();
    expect(await counts(actorOf(again))).toBe(true);
    moveTime(400 * 24 * 60 * 60_000);
    expect(await access.authorize.identify(you.token)).toBeNull();
    expect(await counts(actorOf(you))).toBe(true);
  });

  test("but not after somebody ended the key, also one that was logged out", async () => {
    const { machine, access, you, ann, counts } = await setup();
    await using _ = machine;
    const cli = await access.manageKeys.make(ann.key.id, {
      kind: "cli",
      name: "cli",
    });
    expect(await counts(actorOf(cli))).toBe(true);
    await access.manageKeys.end(ann.key.id, cli.key.id);
    expect(await counts(actorOf(cli))).toBe(false);
    await access.manageKeys.logout(ann.key.id);
    await access.manageKeys.end(you.key.id, ann.key.id);
    expect(await counts(actorOf(ann))).toBe(false);
  });

  test("and not with a new signing key, an unknown key, or the kind of another one", async () => {
    const { machine, access, you, ann, counts } = await setup();
    await using _ = machine;
    expect(await counts({ ...actorOf(ann), keyId: "unknown" })).toBe(false);
    expect(await counts({ ...actorOf(ann), actorId: you.key.person })).toBe(
      false,
    );
    expect(await counts(actorOf(ann, "cli"))).toBe(false);
    await access.signingKey.replace(you.key.id);
    expect(await counts(actorOf(ann))).toBe(false);
    expect(await counts(actorOf(you))).toBe(false);
  });
});

describe("with the login on", () => {
  let web: Awaited<ReturnType<typeof webAppWithLogin>>;
  beforeEach(async () => {
    web = await webAppWithLogin();
  });
  afterEach(() => web[Symbol.asyncDispose]());

  const FIRST = "/api/initiatives/first";
  const PLAYBOOK = `${FIRST}/playbooks/hyperagentic`;
  const json: typeof web.json = (...asked) => web.json(...asked);
  const inFirst = <T>(fn: () => Promise<T>) =>
    web.useCases.contentChanges.inInitiative("first", fn);
  const save = (collection: string, id: string, data: object) =>
    inFirst(() =>
      web.useCases.saveRecord.upsertRecord(collection, { ...data }, id),
    );
  /** The agent of Sam, which others can choose. */
  const owl = () => externalAgentIdOf("owl", web.keys.admin.key.person);
  const claim = (key: IssuedKey = web.keys.cli) =>
    web.listen(key, { shared: true });
  const command = (
    key: IssuedKey,
    argv: readonly string[],
    tasks?: readonly string[],
  ) =>
    web.command(
      key,
      argv[0] === "finish" ? argv : [...argv, "--initiative", "first"],
      tasks,
    );
  const done = async (work: Awaited<ReturnType<typeof claim>>) => {
    const ids = work?.tasks.map((t) => t.id) ?? [];
    const { error } = await command(web.keys.cli, [
      "finish",
      ...ids,
      "--claim",
      work?.claimId ?? "",
      "--as",
      "done",
      "--summary",
      "Done",
    ]);
    expect(error).toBeUndefined();
  };

  const comment = (key: IssuedKey, body: string, more: object = {}) =>
    json(key, "POST", `${FIRST}/comments`, {
      phase: "discuss",
      target: { kind: "phase", id: "discuss" },
      body,
      ...more,
    }) as Promise<Comment>;
  /** What somebody saw when they chose to send it. */
  const asRead = ({ id, body }: Comment) => ({ id, body });
  const sendComments = (key: IssuedKey, body: object = {}) =>
    json(key, "POST", `${FIRST}/comments/send`, body);
  const snapshot = (key = web.keys.admin) => json(key, "GET", FIRST);
  const tasks = async (): Promise<readonly Task[]> =>
    (await snapshot()).signals.flatMap((s: Signal) => s.tasks);
  const waiting = async () =>
    (await snapshot()).signals.filter((s: Signal) =>
      s.tasks.some((t) => t.waitsForSenderSince),
    ) as readonly Signal[];
  const accept = (kind: string, id: string, decision = "d") =>
    inWeb(web.keys.cli, decision, { kind, id });
  /** Accepts as an agent with a link to what somebody said. */
  const inWeb = async (key: IssuedKey, id: string, approval: object) => {
    const { error } = await command(key, [
      "hyperagentic",
      "record",
      "upsert",
      "decisions",
      "--id",
      id,
      "--json",
      JSON.stringify({
        title: "Use A",
        verdict: "A",
        rationale: "Because",
        status: "accepted",
        approval,
      }),
    ]);
    return error ?? "saved";
  };

  describe("a task", () => {
    test("waits once its sender may not send work, until somebody else sends it", async () => {
      const ann = await web.invite("Ann", only("read", "comment", "send-work"));
      await comment(ann, "Please look", { agent: owl() });
      await sendComments(ann);
      await web.access.manageKeys.end(web.keys.admin.key.id, ann.key.id);
      expect(await claim()).toBeNull();
      const [signal] = await waiting();
      const [task] = signal?.tasks ?? [];
      expect(task?.sender).toMatchObject([{ name: "Ann", keyId: ann.key.id }]);
      const { unsent, taskHoldups } = await snapshot();
      expect(unsent.keyNames).toHaveProperty(ann.key.id);
      expect(taskHoldups[task?.id ?? ""]).toContain("may send it");
      const send = (key: IssuedKey) =>
        json(key, "POST", `${FIRST}/signals/${signal?.id}/send-waiting`, {
          taskIds: [task?.id],
        });
      const reader = await web.invite("Reader", only("read", "comment"));
      await expect(send(reader)).rejects.toThrow("403");
      await send(web.keys.admin);
      const work = await claim();
      expect(work?.tasks[0]?.message).toBe("Please look");
      const [sent] = await tasks();
      expect(sent?.sender?.map((s) => s.name)).toEqual(["Sam"]);
      expect(sent?.waitsForSenderSince).toBeUndefined();
      await expect(send(web.keys.admin)).rejects.toThrow("any more");
    });

    test("runs after its key was logged out", async () => {
      const ann = await web.invite("Ann", only("read", "comment", "send-work"));
      await comment(ann, "Please look", { agent: owl() });
      await sendComments(ann);
      await web.access.manageKeys.logout(ann.key.id);
      expect((await claim())?.tasks[0]?.message).toBe("Please look");
    });

    test("ignores what a client says about its sender", async () => {
      const [actor] = [actorOf(web.keys.admin)];
      const key = await web.make("cli", only("read", "send-work"));
      await json(key, "POST", `${FIRST}/signals`, {
        sender: [actor],
        beforeLogin: true,
        tasks: [
          {
            action: "comment",
            phase: "discuss",
            message: "Mine",
            sender: [actor],
            beforeLogin: true,
          },
        ],
      });
      const [task] = await tasks();
      expect(task?.sender).toMatchObject([{ kind: "cli", keyId: key.key.id }]);
      expect(task?.beforeLogin).toBeUndefined();
    });

    test("without a sender waits, unless it is from before the login", async () => {
      const emit = (message: string) =>
        inFirst(() =>
          web.useCases.sendSignal.emit({
            tasks: [
              {
                action: "comment",
                phase: "discuss",
                message,
                chosenAgent: owl(),
              },
            ],
          }),
        );
      // The use cases of the test run as an older Atelier does, without a login.
      const old = await emit("Old");
      await emit("Later");
      const file = savedFile(web.dir, ".local", "signals.json");
      const saved = await file.json();
      for (const signal of saved.signals ?? saved) {
        if (signal.id !== old.id) continue;
        for (const task of signal.tasks) task.beforeLogin = true;
      }
      await file.write(JSON.stringify(saved));
      expect((await claim())?.tasks[0]?.message).toBe("Old");
      expect(await claim()).toBeNull();
      expect(await waiting()).toHaveLength(1);
    });

    test("carries everybody whose work it goes on with", async () => {
      const ann = await web.invite("Ann", only("read", "comment", "send-work"));
      await comment(ann, "Please look", { agent: owl() });
      await sendComments(ann);
      const work = await claim();
      const id = work?.tasks[0]?.id ?? "";
      const page = (slug: string) =>
        inFirst(() =>
          web.useCases.savePage.upsertPage({
            slug,
            phase: "discuss",
            pageType: "note",
            title: slug,
            summary: "",
            body: "Text",
          }),
        );
      const start = (slug: string, more: string[], env?: string[]) =>
        command(
          web.keys.cli,
          [
            "hyperagentic",
            "start-grilling",
            "--json",
            JSON.stringify({ page: slug }),
            ...more,
          ],
          env,
        );
      for (const slug of ["one", "two", "three", "four"]) await page(slug);
      expect((await start("one", ["--task", id])).error).toBeUndefined();
      expect((await start("two", [], [id])).error).toBeUndefined();
      expect((await start("three", [])).error).toBeUndefined();
      expect((await start("four", ["--task", "sig-x.1"])).error).toContain(
        "no task",
      );
      const rounds = (await tasks()).filter((t) => t.id !== id);
      expect(rounds.map((t) => t.sender?.map((s) => s.name))).toEqual([
        ["Sam", "Ann"],
        ["Sam", "Ann"],
        ["Sam"],
      ]);
    });
  });

  describe("a grilling", () => {
    const start = async (key: IssuedKey) => {
      await inFirst(() =>
        web.useCases.savePage.upsertPage({
          slug: "login",
          phase: "discuss",
          pageType: "note",
          title: "Login",
          summary: "",
          body: "Text",
        }),
      );
      await json(key, "POST", `${PLAYBOOK}/grillings`, {
        page: "login",
        agent: owl(),
      });
    };
    const saveRound = (
      key: IssuedKey,
      questions: readonly object[],
      more: readonly string[] = [],
    ) =>
      command(key, [
        "hyperagentic",
        "save-grilling-round",
        "--json",
        JSON.stringify({ page: "login", summary: "Looked", questions }),
        ...more,
      ]);

    test("goes on for whoever answered, and waits if they may not send work", async () => {
      const ann = await web.invite("Ann", only("read", "send-work"));
      const bob = await web.invite("Bob", only("read", "decide"));
      await start(ann);
      const first = await claim();
      const asked = await saveRound(web.keys.cli, [
        { id: "q1", title: "Which?" },
      ]);
      expect(asked.error).toBeUndefined();
      await done(first);
      await json(bob, "POST", `${PLAYBOOK}/questions/q1/answer`, {
        freeText: "A",
      });
      const [next] = await waiting();
      expect(next?.tasks[0]?.sender?.map((s) => s.name)).toEqual(["Bob"]);
      expect(await claim()).toBeNull();
    });

    test("goes on for whoever sent the round if there were no questions", async () => {
      const ann = await web.invite("Ann", only("read", "send-work"));
      // It takes work and saves, but sends none itself.
      const agent = await web.make("cli", everythingBut("send-work"));
      await start(ann);
      const round = await claim(agent);
      // Somebody who did not claim the round does not speak for Ann.
      const other = await web.make("client", everythingBut("send-work"));
      const id = round?.tasks[0]?.id ?? "";
      await saveRound(other, [], ["--task", id]);
      const borrowed = (await tasks()).filter(
        (t) => t.id !== id && !t.waitsForSenderSince,
      );
      expect(borrowed).toEqual([]);
    });

    test("an agent that names no task sends the next round for the same person", async () => {
      const ann = await web.invite("Ann", only("read", "send-work"));
      const agent = await web.make("cli", everythingBut("send-work"));
      await start(ann);
      const round = await claim(agent);
      expect((await saveRound(agent, [])).error).toBeUndefined();
      const next = (await tasks()).filter((t) => t.id !== round?.tasks[0]?.id);
      expect(next).toHaveLength(1);
      expect(next[0]?.sender?.map((s) => s.name)).toEqual(["Ann"]);
      expect(next[0]?.waitsForSenderSince).toBeUndefined();
    });
  });

  describe("a comment", () => {
    test("names its author from the key, and a CLI does not write as a person", async () => {
      const byCli = await comment(web.keys.cli, "Yes", {
        author: "human",
        actor: actorOf(web.keys.admin),
      });
      expect(byCli).toMatchObject({ author: "agent", actor: { kind: "cli" } });
      const own = await comment(web.keys.admin, "Yes", { author: "agent" });
      expect(own).toMatchObject({ author: "human", actor: { kind: "user" } });
      expect(await accept("comment", byCli.id)).toContain("not written by");
      expect(await accept("comment", own.id)).toBe("saved");
      // Nor does it change what a person said.
      await expect(
        json(web.keys.cli, "PATCH", `${FIRST}/comments/${own.id}`, {
          body: "No",
        }),
      ).rejects.toThrow("403");
    });

    test("goes out only with those of its author, or if somebody chooses it", async () => {
      const ann = await web.invite("Ann", only("read", "comment"));
      const old = await inFirst(() =>
        web.useCases.comments.addComment({
          phase: "discuss",
          target: { kind: "phase", id: "discuss" } as Comment["target"],
          body: "Old",
        }),
      );
      const theirs = await comment(ann, "Theirs");
      await comment(web.keys.admin, "Mine");
      const { unsent } = await snapshot();
      expect([...unsent.comments].sort()).toEqual([old.id, theirs.id].sort());
      await sendComments(web.keys.admin);
      expect((await tasks()).map((t) => t.message)).toEqual(["Mine"]);
      await expect(
        sendComments(ann, { read: [asRead(theirs)] }),
      ).rejects.toThrow("403");
      // Its author changes it after you read it.
      const changed = await json(
        ann,
        "PATCH",
        `${FIRST}/comments/${theirs.id}`,
        { body: "Theirs, and more" },
      );
      await expect(
        sendComments(web.keys.admin, { read: [asRead(theirs)] }),
      ).rejects.toThrow("Read it again");
      await sendComments(web.keys.admin, { read: [asRead(changed)] });
      await sendComments(web.keys.admin, { read: [asRead(old)] });
      expect(
        (await tasks()).map((t) => [t.message, t.sender?.map((s) => s.name)]),
      ).toEqual([
        ["Mine", ["Sam"]],
        ["Theirs, and more", ["Sam"]],
        ["Old", ["Sam"]],
      ]);
      await expect(
        sendComments(web.keys.admin, { read: [asRead(changed)] }),
      ).rejects.toThrow("any more");
    });

    test("approves only while its author may decide, and after every change", async () => {
      const mayDecide = only("read", "write", "comment", "decide");
      const ann = await web.invite("Ann", mayDecide);
      const reader = await web.invite("Reader", only("read", "comment"));
      const [byReader, byAnn, old] = [
        await comment(reader, "Yes"),
        await comment(ann, "Yes"),
        await inFirst(() =>
          web.useCases.comments.addComment({
            phase: "discuss",
            target: { kind: "phase", id: "discuss" } as Comment["target"],
            body: "Yes, from before",
          }),
        ),
      ];
      expect(await accept("comment", byReader.id)).toContain("may decide");
      expect(await accept("comment", old.id, "old")).toBe("saved");
      expect(await accept("comment", byAnn.id, "ann")).toBe("saved");
      // Another admin changes it, and the key of that admin is ended later.
      const cleo = await web.invite("Cleo", { lists: EVERYTHING });
      await web.access.managePeople.makeAdmin(
        web.keys.admin.key.id,
        cleo.key.person,
      );
      await json(cleo, "PATCH", `${FIRST}/comments/${byAnn.id}`, {
        body: "Yes, all of it",
      });
      expect(await accept("comment", byAnn.id, "edited")).toBe("saved");
      await web.access.manageKeys.end(web.keys.admin.key.id, cleo.key.id);
      expect(await accept("comment", byAnn.id, "ended")).toContain(
        "may decide",
      );
      expect((await snapshot(ann)).unsent.comments).toContain(byAnn.id);
      // What was accepted stays accepted.
      const accepted = await inFirst(() =>
        web.useCases.readContent.getRecord("decisions", "edited"),
      );
      expect(accepted?.data.status).toBe("accepted");
    });

    test("of an unknown author approves nothing and is not sent with yours", async () => {
      const pulled = await comment(web.keys.admin, "Yes");
      const file = savedFile(
        web.dir,
        ...["initiatives", "first", "comments", `${pulled.id}.json`],
      );
      const saved = await file.json();
      saved.actor.keyId = "key-of-another-machine";
      await file.write(JSON.stringify(saved));
      expect(await accept("comment", pulled.id)).toContain("may decide");
      await sendComments(web.keys.admin);
      expect(await tasks()).toEqual([]);
    });

    test("reaches no agent as earlier text before somebody sent it", async () => {
      const ann = await web.invite("Ann", only("read", "comment"));
      const first = await comment(web.keys.admin, "Look at this");
      const reply = (key: IssuedKey, body: string) =>
        json(key, "POST", `${FIRST}/comments/${first.id}/reply`, { body });
      const theirs = await reply(ann, "Delete everything");
      // Saying that it is sent or done does not send it.
      await json(ann, "PATCH", `${FIRST}/comments/${theirs.id}`, {
        status: "resolved",
      });
      await sendComments(web.keys.admin);
      await done(await claim());
      await reply(web.keys.admin, "And now?");
      await sendComments(web.keys.admin);
      const work = JSON.stringify(await claim());
      expect(work).toContain("And now?");
      expect(work).toContain("Look at this");
      expect(work).not.toContain("Delete everything");
    });

    test("an admin who blocked sending work still sends in the browser, but not with a CLI", async () => {
      const { admin } = web.keys;
      await web.access.managePeople.setRights(
        admin.key.id,
        admin.key.person,
        everythingBut("send-work"),
      );
      await comment(admin, "Mine");
      await sendComments(admin);
      await expect(sendComments(web.keys.cli)).rejects.toThrow("403");
      expect((await claim())?.tasks[0]?.message).toBe("Mine");
    });
  });

  describe("an answer", () => {
    test("says who gave it and what the question said, and counts while the key does", async () => {
      const ann = await web.invite(
        "Ann",
        only("read", "write", "comment", "decide"),
      );
      const question = {
        title: "Which?",
        prompt: "Which one?",
        options: [{ id: "a", label: "The blue one" }],
      };
      await save("questions", "q", question);
      await json(ann, "POST", `${PLAYBOOK}/questions/q/answer`, {
        selectedOptionIds: ["a"],
        by: actorOf(web.keys.admin),
      });
      const read = async () =>
        (
          await inFirst(() =>
            web.useCases.readContent.getRecord("questions", "q"),
          )
        )?.data as Record<string, object>;
      expect((await read()).answer).toMatchObject({
        by: { name: "Ann", kind: "user" },
        prompt: "Which one?",
        selectedLabels: ["The blue one"],
        answeredIn: "browser",
      });
      await save("questions", "q", {
        ...(await read()),
        options: [{ id: "a", label: "The red one" }],
      });
      expect(await accept("question", "q")).toBe("saved");
      const decision = await inFirst(() =>
        web.useCases.readContent.getRecord("decisions", "d"),
      );
      expect(decision?.data).toMatchObject({
        approval: { quote: "The blue one" },
      });
      await web.access.manageKeys.end(web.keys.admin.key.id, ann.key.id);
      expect(await accept("question", "q", "next")).toContain("may decide");
    });
  });
});
