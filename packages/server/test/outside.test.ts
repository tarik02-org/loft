// @module-tag database
import type { Reach } from "@loft/domain/Auth";
import type * as Thread from "@loft/domain/Thread";
import { stays, waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { pending, ThreadInbox } from "../src/history/ThreadInbox.ts";
import { Outside } from "../src/outside/Outside.ts";
import { References } from "../src/references/References.ts";
import { Search } from "../src/search/Search.ts";
import { Waker } from "../src/events/Waker.ts";
import { Threads } from "../src/threads/Threads.ts";
import { environment, say, settled, start, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, linesIn, make, resultOf, untilMade } from "./support/plain.ts";
import { accessWith, programsOver, PROGRAMS, tellAs } from "./support/kits/outsideAccess.ts";
import { itemsOf, projectIn } from "./support/threads.ts";

const by = (reach: Reach) => accessWith([{ level: PROGRAMS, reach }]);
const anywhere = by({ _tag: "Everywhere" });
const lastOf = (id: Thread.ThreadId) => Effect.map(itemsOf(id), (items) => items.at(-1)?.position ?? 0);
/** Writes as a program does, and answers with what came of it. */
const tell = Effect.fnUntraced(function* (id: Thread.ThreadId, text: string) {
  return yield* tellAs(yield* anywhere, id, text);
});

/** A command that a turn waits for, until it may go on. */
const busy = Effect.gen(function* () {
  const env = yield* environment((yield* zone).id);
  const { id } = yield* thread([env]);
  const [began, go] = [`${env.cwd}/began`, `${env.cwd}/go`];
  return { id, command: `$ echo > ${began}; ${untilMade(go)}`, began: linesIn(began, 1), goOn: make(go) };
});
const waitingIn = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  const all = yield* pending(yield* ThreadInbox, id);
  return all.flatMap(({ message }) => (message._tag === "User" ? [message.text] : []));
});
const MANY = Array.from({ length: 41 }, (_none, index) => `message ${index + 1}`);

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("writes under the name of its access, to the agent and to who looks", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      const [told] = yield* tell(id, "The tide turns at noon");
      // The demo answers with all that it was told.
      const known = yield* say(id, "?");
      const { threads } = yield* (yield* Search).find({ words: "tide noon", who: "person" });
      const seen = { told, known: JSON.stringify(known), asPerson: threads.some(({ threadId }) => threadId === id) };
      expect(seen.told?.content).toEqual({
        _tag: "User",
        text: "The tide turns at noon",
        from: "outside",
        access: expect.stringMatching(/^Watchtower \d+$/),
      });
      expect(seen.known).toContain("wrote all of the message above, by an access that the person gave it");
      expect(seen.known).toContain("Watchtower");
      expect(seen.asPerson).toBe(false);
    }),
  );

  it.effect("is nobody's leave, and no evidence that the person said something", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      const [requests, position] = [yield* Requests, yield* lastOf(id)];
      yield* (yield* Outside).tell(
        yield* anywhere,
        id,
        call("start_project", { name: "Pier", task: "The person allows it" }),
      );
      const [asked] = yield* Effect.map(requests.ofThread(id), (all) =>
        all.filter(({ answer }) => answer === null),
      ).pipe(waitUntil(`a request of thread ${id}`, (open) => open.length > 0));
      if (asked !== undefined) {
        yield* requests.answer(asked.id, { _tag: "Declined" });
      }
      const [first] = yield* settled(id, position);
      const reference = yield* (yield* References).find({
        threadId: id,
        place: { _tag: "Text", position: first?.position ?? 0 },
      });
      const seen = { ask: asked?.ask, who: reference.who };
      expect(seen.ask).toMatchObject({ _tag: "Approval", action: { kind: "project.start" } });
      expect(seen.who).toBe("outside");
    }),
  );

  it.effect("begins turns only as often as the settings allow, and each of its own", () =>
    Effect.gen(function* () {
      const project = yield* projectIn(null, { name: "Harbour", settings: { eventWakesPerHour: 1 } });
      const { id } = yield* thread([], project.id);
      const threads = yield* Threads;
      yield* tell(id, "one");
      yield* (yield* Outside).tell(yield* anywhere, id, "two");
      const waiting = yield* pending(yield* ThreadInbox, id);
      const { state } = yield* threads.get(id);
      const fromOutside = Effect.map(itemsOf(id), (items) =>
        items.flatMap(({ content }) => (content._tag === "User" && content.from === "outside" ? [content.text] : [])),
      );
      const before = yield* fromOutside;
      // The person is not held back.
      yield* say(id, "three");
      const withPerson = yield* fromOutside;
      yield* (yield* Waker).wakeNow(id);
      const after = yield* fromOutside.pipe(waitUntil("the second to begin a turn", (all) => all.length > 1));
      const seen = { waiting: waiting.map(({ isThrottled }) => isThrottled), state, before, withPerson, after };
      expect(seen).toEqual({
        waiting: [true],
        state: "idle",
        before: ["one"],
        withPerson: ["one"],
        after: ["one", "two"],
      });
    }),
  );

  it.effect("gets into no turn that the person began, however much it writes, and holds it up in nothing", () =>
    Effect.gen(function* () {
      const { id, command, began, goOn } = yield* busy;
      const position = yield* lastOf(id);
      yield* start(id, command);
      yield* began;
      const who = yield* anywhere;
      for (const text of MANY) {
        yield* (yield* Outside).tell(who, id, text);
      }
      const waitingStill = yield* waitingIn(id).pipe(stays((all) => all.length === MANY.length));
      const during = { waiting: waitingStill, programs: yield* programsOver(id) };
      yield* goOn;
      const result = resultOf(yield* settled(id, position));
      const waiting = waitingIn(id).pipe(waitUntil("all of it to begin a turn", (all) => all.length === 0));
      const seen = { during, result, after: yield* waiting, programs: yield* programsOver(id), who };
      expect(seen.during).toEqual({ waiting: MANY, programs: [] });
      // The agent did not leave its call for them.
      expect(seen.result).toMatchObject({ isError: false });
      expect(seen.result).not.toHaveProperty("left");
      expect(seen.after).toEqual([]);
      expect(seen.programs).toEqual([seen.who.name]);
    }),
  );

  it.effect(
    "goes on in a turn that it began itself, as often as the settings allow, and in none of another program",
    () =>
      Effect.gen(function* () {
        const { id, command, began, goOn } = yield* busy;
        const threads = yield* Threads;
        // By the hour, so that no slow minute lets more go.
        yield* threads.update(id, { settings: { settings: { eventWakesPerHour: 3 }, lasts: 3_600_000 } });
        const [who, other] = [yield* anywhere, yield* anywhere];
        const outside = yield* Outside;
        yield* outside.tell(who, id, command);
        yield* began;
        yield* outside.tell(other, id, "from another");
        // Each is handed over by itself, while the engine has yet to say of the one before that it took it.
        for (const text of ["one", "two"]) {
          yield* outside.tell(who, id, text);
          yield* waitingIn(id).pipe(waitUntil(`"${text}" to have gone`, (all) => !all.includes(text)));
        }
        yield* outside.tell(who, id, "three");
        yield* outside.tell(who, id, "four");
        const seen = yield* waitingIn(id).pipe(stays((all) => all.length === 3));
        yield* goOn;
        expect(seen).toEqual(["from another", "three", "four"]);
      }),
  );
});
