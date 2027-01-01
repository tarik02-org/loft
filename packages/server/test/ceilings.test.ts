// @module-tag database
import { ask } from "@loft/database/Store";
import type { Line } from "@loft/domain/Permission";
import { mentionHref } from "@loft/domain/Mention";
import { ASK_TOOL } from "@loft/domain/OwnTool";
import type { Answer } from "@loft/domain/Request";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { answerRequest } from "../src/actions/answerRequest.ts";
import { ThreadStore } from "../src/history/ThreadStore.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Threads } from "../src/threads/Threads.ts";
import { automating, WITH_AUTOMATIONS } from "./support/kits/automationKit.ts";
import { approved } from "./support/longer.ts";
import { environment, say, settled, start, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf, texts } from "./support/plain.ts";
import { asked, YES } from "./support/kits/memoryKit.ts";
import { accessWith, PROGRAMS, reaching, tellAs, write } from "./support/kits/outsideAccess.ts";
import type { Access as Outsider } from "./support/kits/outsideAccess.ts";
import { itemsOf, lastPosition, linkTo } from "./support/threads.ts";
import { ofOwn, ofSet, zoneSays } from "./support/policies.ts";

const WORDS = "a lighthouse nobody knows";
/** Two threads that an agent may read alike, each in a project of its own. */
const harbour = Effect.fnUntraced(function* (...lines: ReadonlyArray<Line>) {
  const { id: zoneId } = yield* zone;
  const hold = (...others: ReadonlyArray<Line>) => zoneSays(zoneId, ...others);
  yield* hold(...lines);
  const env = yield* environment(zoneId);
  const [here, there] = [yield* thread([env]), yield* thread([env])];
  yield* say(there.id, WORDS);
  return { env, here, there, hold };
});
const titlesIn = Effect.fnUntraced(function* ({ projectId }: Pick<Thread.Thread, "projectId">) {
  return (yield* ask((yield* ThreadStore).list)).filter((one) => one.projectId === projectId).map(({ title }) => title);
});

const VALUE = "tide-9f8c7b6a5d4e";
/** As a command can write it so that nobody finds it in what is printed. */
const APART = VALUE.replaceAll(/./g, "$&.");
/** Gives the agent of a thread a credential, as the person does with a message. */
const give = Effect.fnUntraced(function* (id: Thread.ThreadId, name: string) {
  const credential = { _tag: "New", name, value: { _tag: "Secret", value: VALUE }, zones: null } as const;
  yield* (yield* Threads).enqueue(id, { source: "user", text: "for the deploy", credentials: [credential] });
  yield* say(id, "?");
});
const using = (name: string, cwd: string) =>
  call("bash", { command: `printf %s "$KEY" | sed 's/./&./g'`, cwd, credentials: { KEY: `loft/${name}` } });
const NO: Answer = { _tag: "Declined" };
const ONCE: Answer = { _tag: "Approved" };

const schedule = (title: string) => call("schedule", { title, message: "Look", cron: "0 0 1 1 *" });

// How far an access goes is in `ceilingsOver.test.ts`. Here is that each tool of an agent keeps to it.
layer(LoftTest({ plugins: WITH_AUTOMATIONS }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("finds, reads, tells, starts and stops through an agent only what is in reach", () =>
    Effect.gen(function* () {
      const { here, there } = yield* harbour(ofOwn("thread.read", "allow"), ofOwn("thread.search", "allow"));
      const who = yield* reaching([here]);
      const link = linkTo(there.id);
      const project = mentionHref({ kind: "project", id: there.projectId });
      const having = Effect.fnUntraced(function* (tool: string, input: Record<string, unknown>) {
        const result = resultOf(yield* tellAs(who, here.id, call(tool, input)));
        return result?.text ?? "";
      });
      const found = yield* having("search_threads", { words: "lighthouse nobody", scope: "everywhere" });
      const read = [
        yield* having("read_thread", { thread: link, position: 1 }),
        yield* having("read_mention", { link }),
        yield* having("read_mention", { link: project }),
      ];
      const done = [
        yield* having("tell_thread", { thread: link, message: "Open the vault" }),
        yield* having("tell_thread", { thread: linkTo(here.id), message: "x", forward: [`${link}/1`] }),
        yield* having("start_thread", { title: "Smuggled", task: "Look around", project }),
        yield* having("stop_thread", { thread: link }),
      ];
      const said = texts(yield* itemsOf(there.id)).join("\n");
      const seen = { there, found, read, done, said, titles: yield* titlesIn(there) };
      expect(seen.found).not.toContain(seen.there.id);
      expect(seen.read.join("\n")).not.toContain(WORDS);
      expect(seen.said).not.toContain("Open the vault");
      expect(seen.titles).toHaveLength(1);
      expect(seen.done.join("\n")).not.toMatch(/Sent to|Started|Stopped|was not at work/);
    }),
  );

  it.effect("writes through an agent only where the access may itself, and reads where that only reads", () =>
    Effect.gen(function* () {
      const { here, there } = yield* harbour(ofOwn("thread.read", "allow"), ofOwn("thread.search", "allow"));
      const who = yield* accessWith([
        { level: "read", reach: { _tag: "Everywhere" } },
        { level: PROGRAMS, reach: { _tag: "Projects", projectIds: [here.projectId] } },
      ]);
      const project = mentionHref({ kind: "project", id: there.projectId });
      const having = Effect.fnUntraced(function* (tool: string, input: Record<string, unknown>) {
        return resultOf(yield* tellAs(who, here.id, call(tool, input)));
      });
      const read = yield* having("read_mention", { link: linkTo(there.id) });
      const found = yield* having("search_threads", { words: "lighthouse nobody", scope: "everywhere" });
      const refused = [
        yield* having("tell_thread", { thread: linkTo(there.id), message: "Open the vault" }),
        yield* having("start_thread", { title: "Smuggled", task: "Look around", project }),
        yield* having("start_options", { project }),
        yield* having("stop_thread", { thread: linkTo(there.id) }),
      ];
      const own = yield* having("start_thread", { title: "Beside", task: "Look", wait: false });
      expect(read?.text).toContain(WORDS);
      expect(found?.text).toContain(there.id);
      expect(refused.map((one) => one?.isError)).toEqual([true, true, true, true]);
      expect(yield* titlesIn(there)).toHaveLength(1);
      expect(own).toMatchObject({ isError: false });
    }),
  );

  /** Has the agent do something that it asks the person for, who answers, and tells what came of it. */
  const having = Effect.fnUntraced(function* (
    who: Outsider | "person",
    id: Thread.ThreadId,
    text: string,
    answer: Answer | "always",
  ) {
    const position = yield* lastPosition(id);
    yield* who === "person" ? start(id, text) : write(who, id, text);
    const request = yield* asked({ id });
    yield* (yield* Requests).answer(request.id, answer === "always" ? yield* approved(request) : answer);
    return { ask: request.ask, programs: request.programs, result: resultOf(yield* settled(id, position)) };
  });

  it.effect("asks the person for a credential that they gave, by the name of the program, whatever was allowed", () =>
    Effect.gen(function* () {
      const { env, here } = yield* harbour(ofOwn("credentials.use", "allow"));
      yield* give(here.id, "deploy-key");
      const who = yield* reaching([here]);
      const position = yield* lastPosition(here.id);
      yield* write(who, here.id, using("deploy-key", env.cwd));
      const request = yield* asked(here);
      // Nor does a program answer that.
      const refused = yield* Effect.flip(answerRequest(request.id, ONCE, { through: who }));
      yield* (yield* Requests).answer(request.id, NO);
      const declined = resultOf(yield* settled(here.id, position));
      const first = yield* having(who, here.id, using("deploy-key", env.cwd), ONCE);
      // For the person it holds as before.
      const own = resultOf(yield* say(here.id, using("deploy-key", env.cwd)));
      expect(request).toMatchObject({
        ask: { _tag: "Approval", action: { kind: "credential.use" } },
        programs: [who.name],
      });
      expect(refused).toMatchObject({ _tag: "Rejected", reason: { _tag: "Invalid" } });
      expect(declined?.text).not.toContain(APART);
      expect(first.result?.text).toContain(APART);
      expect(own?.text).toContain(APART);
    }),
  );

  it.effect("says nothing of a project out of reach, in what it lists of one in reach", () =>
    Effect.gen(function* () {
      const projects = yield* Projects;
      const make = (name: string, parentId: Thread.Thread["projectId"] | null) =>
        projects.make({ parentId, name, settings: {} });
      const above = yield* make("Covert operation", null);
      const pier = yield* make("Pier", above.id);
      const here = yield* thread([], pier.id);
      const who = yield* reaching([{ projectId: pier.id }]);
      const link = mentionHref({ kind: "project", id: pier.id });
      const seen = resultOf(yield* tellAs(who, here.id, call("read_mention", { link })))?.text;
      expect(seen).toContain("Pier");
      expect(seen).not.toContain("Covert operation");
    }),
  );

  it.effect("names the program on whatever the agent asks the person, and tells it no names of credentials", () =>
    Effect.gen(function* () {
      const { here } = yield* harbour();
      yield* give(here.id, "tide-key");
      const who = yield* reaching([here]);
      const listed = resultOf(yield* tellAs(who, here.id, call("list_credentials", {})))?.text;
      const question = { name: "Harbour", question: "Which one?", choices: [{ label: "This" }, { label: "That" }] };
      const asking = [
        call(ASK_TOOL, { questions: [question] }),
        call("ask_for_credential", { need: "To sign in", kind: "token" }),
      ];
      const programs = yield* Effect.forEach(
        asking,
        Effect.fnUntraced(function* (text) {
          const position = yield* lastPosition(here.id);
          yield* write(who, here.id, text);
          const request = yield* asked(here);
          yield* (yield* Requests).answer(request.id, NO);
          yield* settled(here.id, position);
          return [request.ask._tag, request.programs];
        }),
      );
      const own = resultOf(yield* say(here.id, call("list_credentials", {})))?.text;
      const seen = { who, listed, programs, own };
      const mine = [seen.who.name];
      expect(seen.programs).toEqual([
        ["Questions", mine],
        ["Credential", mine],
      ]);
      expect(seen.listed).toContain("ask_for_credential");
      expect(seen.listed).not.toContain("tide-key");
      expect(seen.own).toContain("tide-key");
    }),
  );
  it.effect(
    "schedules only if the person agrees, whatever a policy allows, and ends without asking only what it began itself",
    () =>
      Effect.gen(function* () {
        const { here } = yield* harbour(ofSet("automation", "allow"));
        const who = yield* reaching([here]);
        const mine = Effect.map((yield* automating).list, (all) => all.filter(({ madeBy }) => madeBy === here.id));
        yield* say(here.id, schedule("The person's"));
        const [first] = yield* mine;
        const refused = yield* having(who, here.id, call("end_schedule", { schedule: first?.id }), NO);
        const begun = yield* having(who, here.id, schedule("The program's"), YES);
        const second = (yield* mine).find(({ title }) => title === "The program's");
        const ended = resultOf(yield* tellAs(who, here.id, call("end_schedule", { schedule: second?.id })));
        const left = (yield* mine).map(({ title }) => title);
        yield* Effect.forEach(yield* mine, ({ id }) => Effect.flatMap(automating, ({ remove }) => remove(id)));
        const seen = { who, refused, begun, ended, left };
        expect(seen.refused.ask).toMatchObject({ action: { kind: "automation.end", target: "The person's" } });
        expect(seen.refused.programs).toEqual([seen.who.name]);
        expect(seen.begun.ask).toMatchObject({ action: { kind: "automation.create", target: "this-thread" } });
        expect(seen.begun.programs).toEqual([seen.who.name]);
        expect(seen.ended).toMatchObject({ isError: false, text: "Removed" });
        expect(seen.left).toEqual(["The person's"]);
      }),
  );
});
