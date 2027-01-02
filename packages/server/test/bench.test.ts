import { CallId } from "@loft/domain/CallId";
import { passing, waitUntil } from "@loft/domain/testing/waiting";
import * as Tool from "@loft/engine/Tool";
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";

import { begin, callOf, makeBenchHere } from "./support/kits/benchHere.ts";

// Calls that an agent goes on without, on a bench without an engine. That engines do so is in `leftCalls.test.ts`.

/** Messages that wait to be read. */
const ofPerson = (id: string) => ({ id, message: { _tag: "User", text: "be quick" } }) as const;
const ofAutomation = (id: string) =>
  ({ id, message: { _tag: "User", text: "it is nine", from: "automation" } }) as const;
const taken = (messageId: string) => [{ _tag: "Taken", messageId, nativeId: messageId }] as const;
const LATER = { _tag: "Later" } as const;

const said = (exit: Exit.Exit<string | Tool.ToolOutput, Tool.ToolFailure>) =>
  Exit.isSuccess(exit) ? Tool.outputOf(exit.value).text : undefined;
/** What came of it once so much time has gone by. */
const after = <A, E>(fiber: Fiber.Fiber<A, E>, time: Parameters<typeof passing>[0]) =>
  Effect.sync(() => fiber.pollUnsafe()).pipe(passing(time));

it.effect("goes on without a call for a message, and sends once what that comes to", () =>
  Effect.gen(function* () {
    const here = yield* makeBenchHere;
    const { bench, slow, go, goesOn } = yield* here.server();
    yield* here.show("a");
    const waited = yield* begin(slow, "a");
    yield* bench.heard(ofPerson("m1"));
    const told = said(yield* Fiber.join(waited));
    const during = [goesOn(), bench.toldOf(CallId.make("a")), here.sent().length];
    yield* go;
    yield* bench.settled;
    // The engine asks for it once more, as after a restart.
    const again = said(yield* callOf(slow, "a"));
    expect(told).toMatch(/^This goes on beside you as call-1, and has not ended\. A message was sent to you/);
    expect(during).toEqual([true, "goesOn", 0]);
    expect(here.sent()).toMatchObject([{ callId: "a", call: "call-1", name: "slow", state: "done", text: "done" }]);
    expect(here.woken).toEqual([here.threadId]);
    expect(goesOn()).toBe(false);
    expect(again).toContain("call-1");
    expect(here.ran).toEqual(["a"]);
  }),
);

it.effect("does not begin what takes long once a message waits, and does what is short", () =>
  Effect.gen(function* () {
    const here = yield* makeBenchHere;
    const { bench, slow, quick, go } = yield* here.server({ begun: ["old"] });
    yield* bench.heard(ofPerson("m1"));
    const refused = yield* callOf(slow, "a");
    const short = yield* callOf(quick, "b");
    // An earlier process may have begun this one, so it goes on.
    const old = yield* callOf(slow, "old");
    bench.follow(taken("m1"));
    yield* go;
    const next = yield* callOf(slow, "c");
    // It was taken before anybody could say that it waits.
    bench.follow(taken("m2"));
    yield* bench.heard(ofPerson("m2"));
    const later = yield* callOf(slow, "d");
    expect(Exit.isFailure(refused)).toBe(true);
    expect(short).toEqual(Exit.succeed("done"));
    expect(said(old)).toContain("goes on beside you as call-1");
    expect([next, later]).toEqual([Exit.succeed("done"), Exit.succeed("done")]);
    expect(here.ran).toEqual(["b", "old", "c", "d"]);
    expect(["a", "b", "old"].map((id) => bench.toldOf(CallId.make(id)))).toEqual(["notRun", undefined, "goesOn"]);
  }),
);

it.effect("leaves all that an agent waits for once it has waited for ten minutes, and works for itself", () =>
  Effect.gen(function* () {
    const here = yield* makeBenchHere;
    const { slow, held } = yield* here.server({
      calls: [{ callId: CallId.make("a/1"), name: "bash", input: "make", state: "running", error: null }],
    });
    const isAnswered = yield* Deferred.make<void>();
    const asks = held("asks", () =>
      Effect.flatMap(Tool.CallWaits, (around) => around(Deferred.await(isAnswered))).pipe(Effect.andThen(Effect.never)),
    );
    const asking = yield* begin(asks, "asks");
    const first = yield* begin(slow, "a");
    const early = yield* after(first, "6 minutes");
    const second = yield* begin(slow, "b");
    yield* after(second, "5 minutes");
    const left = [said(yield* Fiber.join(first)), said(yield* Fiber.join(second))];
    const waits = yield* after(asking, "20 minutes");
    yield* Deferred.succeed(isAnswered, undefined);
    // Its wait is over by the clock of the moment in which it hears of that.
    yield* after(asking, "1 second");
    const still = yield* after(asking, "9 minutes");
    yield* after(asking, "2 minutes");
    const last = said(yield* Fiber.join(asking));
    expect([early, waits, still]).toEqual([undefined, undefined, undefined]);
    expect(left).toEqual([
      expect.stringMatching(
        /as call-\d: it has run for 1[01] minutes, and has not ended[^]*\[running\] bash make[^]*so far$/,
      ),
      expect.stringMatching(/as call-\d: it has run for [45] minutes, and has not ended/),
    ]);
    // For as long as it waited it did nothing.
    expect(last).toMatch(/as call-3: it has run for 1[01] minutes/);
  }),
);

it.effect("leaves a call for what is no person's word only after two minutes, and begins others all the same", () =>
  Effect.gen(function* () {
    const here = yield* makeBenchHere;
    const { bench, slow, go } = yield* here.server();
    const first = yield* begin(slow, "a");
    yield* after(first, "5 minutes");
    yield* bench.heard(ofAutomation("m1"));
    const early = yield* after(first, "1 minute");
    yield* after(first, "90 seconds");
    const left = said(yield* Fiber.join(first));
    const second = yield* begin(slow, "b");
    bench.follow(taken("m1"));
    const later = yield* after(second, "5 minutes");
    yield* go;
    expect([early, later]).toEqual([undefined, undefined]);
    expect(left).toContain("A message was sent to you, and comes next.");
    expect(yield* Fiber.join(second)).toEqual(Exit.succeed("done"));
  }),
);

it.effect("goes on at once without what is to run in the background, also where a script calls it", () =>
  Effect.gen(function* () {
    const here = yield* makeBenchHere;
    const { held, slow } = yield* here.server();
    const aside = held("aside", () => Effect.never, { inBackground: true });
    const alone = said(yield* callOf(aside, "a"));
    const script = yield* begin(slow, "b");
    yield* begin(aside, "b/1", { inScript: true });
    const left = said(yield* Fiber.join(script));
    expect(alone).toMatch(/^This goes on beside you as call-1, and has not ended\. What/);
    expect(left).toContain("as call-2");
  }),
);

it.effect("goes on with a call after a restart, and sends what it comes to once", () =>
  Effect.gen(function* () {
    const here = yield* makeBenchHere;
    yield* here.show("a");
    yield* here.show("b");
    const first = yield* here.server();
    const once = first.held("once", () => Effect.never, { resumable: false });
    const both = [yield* begin(first.slow, "a"), yield* begin(once, "b")];
    yield* first.bench.heard(ofPerson("m1"));
    yield* Effect.forEach(both, Fiber.join);
    yield* first.end;
    const between = here.sent().length;

    const second = yield* here.server();
    second.held("once", () => Effect.succeed("done twice"), { resumable: false });
    const unknown = yield* second.left.unknown;
    yield* second.bench.takeUp;
    yield* second.go;
    yield* second.bench.settled;
    yield* second.end;
    const third = yield* here.server();
    yield* third.bench.takeUp;
    yield* third.bench.settled;
    expect(between).toBe(0);
    expect([...unknown]).toEqual([here.threadId]);
    expect(here.ran).toEqual(["a", "a"]);
    expect(here.sent().toSorted((one, other) => one.callId.localeCompare(other.callId))).toMatchObject([
      { callId: "a", call: "call-1", state: "done", text: "done" },
      { callId: "b", call: "call-2", state: "failed", text: Tool.CUT_OFF },
    ]);
  }),
);

it.effect("counts what an agent waited for a call before a restart", () =>
  Effect.gen(function* () {
    const here = yield* makeBenchHere;
    yield* here.show("a", 6 * 60_000);
    const { slow } = yield* here.server({ begun: ["a"] });
    const waited = yield* begin(slow, "a");
    const early = yield* after(waited, "3 minutes");
    yield* after(waited, "2 minutes");
    expect(early).toBeUndefined();
    expect(said(yield* Fiber.join(waited))).toMatch(/it has run for 1[01] minutes/);
  }),
);

it.effect("lets the agent look at what goes on, and stop it, and sends nothing more of it", () =>
  Effect.gen(function* () {
    const here = yield* makeBenchHere;
    const { left, bench, slow, goesOn } = yield* here.server();
    const tool = left.toolFor(here.threadId);
    const use = (what: "look" | "stop", call = "call-1") =>
      callOf(tool, `${what} ${call}`, { input: { call, do: what } });
    yield* here.show("a");
    const waited = yield* begin(slow, "a");
    yield* bench.heard(ofPerson("m1"));
    yield* Fiber.join(waited);
    const [looked, stopped] = [said(yield* use("look")), said(yield* use("stop"))];
    const [again, other] = [yield* use("look"), yield* use("stop", "call-7")];
    expect(looked).toMatch(/goes on.*so far/s);
    expect(stopped).toMatch(/is stopped.*so far/s);
    expect(JSON.stringify(again)).toContain("does not go on any more");
    expect(JSON.stringify(other)).toContain("There is no call-7");
    expect([goesOn(), here.sent()]).toEqual([false, []]);
    expect(yield* here.store.all).toMatchObject([{ outcome: { state: "stopped" }, endedBy: "stop call-1" }]);
  }),
);

it.effect("returns from stop while a call is still cleaning up", () =>
  Effect.gen(function* () {
    const here = yield* makeBenchHere;
    const { left, bench, held, isAwaited } = yield* here.server();
    const close = yield* Deferred.make<void>();
    const tool = held("slowClose", () => Effect.ensuring(Effect.never, Deferred.await(close)), { inBackground: true });
    yield* here.show("a");
    yield* callOf(tool, "a");
    const stop = yield* begin(left.toolFor(here.threadId), "stop", { input: { call: "call-1", do: "stop" } });
    const early = yield* after(stop, "4 seconds");
    const answer = yield* after(stop, "1 second");
    const holdsUpAnswer = isAwaited();
    yield* Deferred.succeed(close, undefined);
    expect([early, holdsUpAnswer]).toEqual([undefined, false]);
    expect(answer).toBeDefined();
    expect(said(yield* Fiber.join(stop))).toContain("call-1 is stopping");
    yield* bench.settled;
    expect(yield* here.store.all).toMatchObject([{ outcome: { state: "stopped" }, endedBy: "stop" }]);
    expect(here.sent()).toEqual([]);
  }),
);

it.effect("times out a quick call blocking a message even if cleanup hangs, excluding time waiting for a person", () =>
  Effect.gen(function* () {
    const here = yield* makeBenchHere;
    const { held, bench, quick } = yield* here.server();
    const answer = yield* Deferred.make<void>();
    const close = yield* Deferred.make<void>();
    const closing = yield* Deferred.make<void>();
    const cleanup = Effect.andThen(Deferred.succeed(closing, undefined), Deferred.await(close));
    const run = Effect.fnUntraced(function* () {
      const waits = yield* Tool.CallWaits;
      yield* waits(Deferred.await(answer));
      return yield* Effect.onInterrupt(Effect.never, () => cleanup);
    });
    const call = yield* begin(held("stuck", run, { leavable: false }), "a");
    const waiting = yield* after(call, "1 hour");
    yield* Deferred.succeed(answer, undefined);
    const working = yield* after(call, "10 minutes");
    yield* bench.heard(ofPerson("m1"));
    const timedOut = yield* after(call, "2 minutes");
    yield* Deferred.succeed(close, undefined);
    expect([waiting, working]).toEqual([undefined, undefined]);
    expect(timedOut).toBeDefined();
    expect(yield* Deferred.isDone(closing)).toBe(true);
    const failure = yield* Fiber.join(call).pipe(Effect.flatten, Effect.flip);
    expect(failure.message).toContain("timed out");
    bench.follow(taken("m1"));
    expect(yield* callOf(quick, "b")).toEqual(Exit.succeed("done"));
  }),
);

it.effect("sends what a call came to that had ended just before its agent stopped it", () =>
  Effect.gen(function* () {
    const here = yield* makeBenchHere;
    const [isWriting, mayWrite] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
    const { left, bench, slow, go } = yield* here.server({
      completed: (result) =>
        Deferred.succeed(isWriting, undefined).pipe(Effect.andThen(Deferred.await(mayWrite)), Effect.as(result)),
    });
    yield* here.show("a");
    const waited = yield* begin(slow, "a");
    yield* bench.heard(ofPerson("m1"));
    yield* Fiber.join(waited);
    yield* go;
    yield* Deferred.await(isWriting);
    const answers = yield* Effect.forEach(["look", "stop"], (what) =>
      callOf(left.toolFor(here.threadId), what, { input: { call: "call-1", do: what } }),
    );
    yield* Deferred.succeed(mayWrite, undefined);
    yield* bench.settled;
    expect(answers.map(said)).toEqual(Array(2).fill("call-1 has ended. What it came to is sent to you by itself."));
    expect(here.sent()).toMatchObject([{ call: "call-1", state: "done", text: "done" }]);
    expect(here.woken).toEqual([here.threadId]);
  }),
);

it.effect("ends calls with their agent: at once what it waits for, and what goes on for its next message", () =>
  Effect.gen(function* () {
    const here = yield* makeBenchHere;
    const { left, bench, slow, goesOn } = yield* here.server();
    yield* here.show("a");
    const awaited = yield* begin(slow, "a");
    yield* Fiber.interrupt(awaited);
    const none = [goesOn(), (yield* here.store.all).length];
    const waited = yield* begin(slow, "b");
    yield* here.show("b");
    yield* bench.heard(ofPerson("m1"));
    yield* Fiber.join(waited);
    yield* left.endAll(here.threadId, LATER);
    expect(none).toEqual([false, 0]);
    expect([goesOn(), here.sent(), here.woken]).toEqual([false, [], []]);
    expect(yield* here.store.all).toMatchObject([{ outcome: { state: "stopped", text: "so far" }, endedBy: null }]);
  }),
);

it.effect("ends the calls there are as it is asked for that, and none that comes until then", () =>
  Effect.gen(function* () {
    const here = yield* makeBenchHere;
    const { left, bench, slow, goesOn } = yield* here.server();
    const ending = left.endAll(here.threadId, LATER);
    const waited = yield* begin(slow, "a");
    yield* here.show("a");
    yield* bench.heard(ofPerson("m1"));
    yield* Fiber.join(waited);
    yield* ending;
    expect(goesOn()).toBe(true);
    yield* left.endAll(here.threadId, LATER);
    expect(goesOn()).toBe(false);
  }),
);

it.effect("sends nothing of a call that the thread does not show any more, and ends it", () =>
  Effect.gen(function* () {
    const here = yield* makeBenchHere;
    const { left, bench, slow, go, goesOn } = yield* here.server();
    yield* here.show("a");
    yield* here.show("b");
    const both = [yield* begin(slow, "a"), yield* begin(slow, "b")];
    yield* bench.heard(ofPerson("m1"));
    yield* Effect.forEach(both, Fiber.join);
    yield* here.hide("a");
    yield* left.endStrays(here.threadId);
    const [stray] = yield* here.store.all;
    const still = goesOn();
    yield* here.hide("b");
    yield* go;
    yield* bench.settled;
    expect(stray).toMatchObject({ callId: "a", outcome: { state: "stopped" } });
    expect(still).toBe(true);
    expect((yield* here.store.all)[1]).toMatchObject({ callId: "b", outcome: { state: "done" } });
    expect([here.sent(), here.woken]).toEqual([[], []]);
  }),
);

it.effect("keeps nothing of a call once another server has the thread", () =>
  Effect.gen(function* () {
    const here = yield* makeBenchHere;
    const { bench, slow, lose, goesOn } = yield* here.server();
    yield* here.show("a");
    const [left, late] = [yield* begin(slow, "a"), yield* begin(slow, "b")];
    yield* bench.heard(ofPerson("m1"));
    yield* Effect.forEach([left, late], Fiber.join);
    yield* lose;
    yield* bench.settled;
    const during = goesOn();
    bench.follow(taken("m1"));
    const waited = yield* begin(slow, "c");
    yield* bench.heard(ofPerson("m2"));
    const refused = yield* Fiber.join(waited);
    expect(during).toBe(false);
    expect((yield* here.store.all).map(({ outcome }) => outcome)).toEqual([null, null]);
    expect(JSON.stringify(refused)).toContain(Tool.TAKEN_OVER);
    expect(here.sent()).toEqual([]);
  }),
);

it.effect(
  "keeps what a person answered to a call that was stopped for as long as its result may be recorded anew",
  () =>
    Effect.gen(function* () {
      const here = yield* makeBenchHere;
      const { bench, held } = yield* here.server();
      const asking = held(
        "asking",
        () =>
          Effect.flatMap(Tool.CallStop, ({ cameTo }) =>
            Effect.onInterrupt(Effect.never, () =>
              Effect.sync(() => cameTo({ text: "The person answered.", byPerson: ["SQLite"] })),
            ),
          ),
        { leavable: false },
      );
      yield* Fiber.interrupt(yield* begin(asking, "asks"));
      const late = [1, 2].map(() => bench.lateOf(CallId.make("asks"))?.byPerson);
      expect(late).toEqual([["SQLite"], ["SQLite"]]);
    }),
);

/** A command that prints nothing until the test ends it, as the terminals tell of one. */
const silently =
  (go: Deferred.Deferred<void>, more: Partial<Tool.Silence> = {}): Tool.Tool["run"] =>
  (_input, { callId }) =>
    Effect.flatMap(Tool.CallSilences, (around) =>
      Deferred.await(go).pipe(
        around({ callId, command: "make", since: 0, printed: "so far", isInteractive: false, ...more }),
        Effect.as("done"),
      ),
    );

it.effect("goes on without a command that is silent, tells of it once more after an hour, and then not again", () =>
  Effect.gen(function* () {
    const here = yield* makeBenchHere;
    yield* here.show("a", 0);
    const { held, bench } = yield* here.server();
    const go = yield* Deferred.make<void>();
    const waited = yield* begin(held("bash", silently(go)), "a");
    const told = said(yield* Fiber.join(waited));
    const sentAfter = (time: Parameters<typeof passing>[0]) => Effect.sync(() => here.sent()).pipe(passing(time));
    const early = yield* sentAfter("50 minutes");
    const again = yield* sentAfter("11 minutes");
    const later = yield* sentAfter("9 hours");
    yield* Deferred.succeed(go, undefined);
    yield* bench.settled;
    expect(told).toMatch(/as call-1, and has not ended[^]*call-1 printed nothing for 0 minutes[^]*so far$/);
    expect(early).toEqual([]);
    expect(again).toMatchObject([{ call: "call-1", state: "silent" }]);
    expect(again[0]?.text).toMatch(/printed nothing for 6[01] minutes[^]*not told of this again/);
    expect(later).toHaveLength(1);
    expect(here.sent()).toMatchObject([{ state: "silent" }, { state: "done", text: "done" }]);
    expect(here.woken).toHaveLength(2);
  }),
);

it.effect("wakes an agent as a command is silent that it went on without before, and says what that waits for", () =>
  Effect.gen(function* () {
    const here = yield* makeBenchHere;
    yield* here.show("a");
    const { held, bench } = yield* here.server();
    const [isSilent, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
    const typed = held("bash", (input, call) =>
      Effect.andThen(
        Deferred.await(isSilent),
        silently(go, { callId: CallId.make("a/1"), command: "npm login", isInteractive: true })(input, call),
      ),
    );
    const waited = yield* begin(typed, "a");
    yield* bench.heard(ofPerson("m1"));
    yield* Fiber.join(waited);
    const needs = Effect.map(Effect.orDie(here.store.ofThread(here.threadId)), ([one]) => one?.needsPerson);
    const before = yield* needs;
    yield* Deferred.succeed(isSilent, undefined);
    const during = yield* needs.pipe(
      passing("1 second"),
      waitUntil("the thread to need the person", (is) => is === true),
    );
    const [silent] = here.sent();
    yield* Deferred.succeed(go, undefined);
    yield* bench.settled;
    expect([before, during]).toEqual([false, true]);
    expect(silent).toMatchObject({ call: "call-1", name: "bash", state: "silent" });
    expect(silent?.text).toMatch(/^A command that call-1 has called printed nothing for .*: npm login\n/);
    expect(silent?.text).toContain("the person is shown that it waits for them");
    expect(here.woken).toHaveLength(2);
  }),
);

it.effect("tells of a question at once with what to do, and still of a long silence after it was answered", () =>
  Effect.gen(function* () {
    const here = yield* makeBenchHere;
    yield* here.show("a", 0);
    const { held, bench } = yield* here.server();
    const [answered, isSilent, go] = [
      yield* Deferred.make<void>(),
      yield* Deferred.make<void>(),
      yield* Deferred.make<void>(),
    ];
    const asks = { loginAt: "https://known.example", instead: "Use `repos__pull`." };
    const asking = held(
      "bash",
      Effect.fnUntraced(function* (input, call) {
        const printed = "Username for 'https://known.example':";
        yield* silently(answered, { printed, isInteractive: true, question: asks })(input, call);
        yield* Deferred.await(isSilent);
        return yield* silently(go)(input, call);
      }),
    );
    const told = said(yield* Fiber.join(yield* begin(asking, "a")));
    yield* Deferred.succeed(answered, undefined);
    yield* Effect.void.pipe(passing("10 minutes"));
    yield* Deferred.succeed(isSilent, undefined);
    const sent = yield* Effect.sync(() => here.sent()).pipe(passing("1 second"));
    yield* Deferred.succeed(go, undefined);
    yield* bench.settled;
    expect(told).toMatch(
      /call-1 waits for an answer to what it asks[^]*Use `repos__pull`\.[^]*\nUsername for 'https:\/\/known\.example':$/,
    );
    expect(told).not.toContain("printed nothing");
    expect(sent).toMatchObject([{ state: "silent", text: expect.stringContaining("printed nothing for") }]);
  }),
);

it.effect(
  "tells no more of a silence that its agent has muted, also after a restart, and still of what it comes to",
  () =>
    Effect.gen(function* () {
      const here = yield* makeBenchHere;
      yield* here.show("a");
      const go = yield* Deferred.make<void>();
      const first = yield* here.server();
      // It is told of the silence in the place of a result, and would be once more after an hour.
      const told = said(yield* Fiber.join(yield* begin(first.held("bash", silently(go)), "a")));
      const muted = said(
        yield* callOf(first.left.toolFor(here.threadId), "mute", { input: { call: "call-1", do: "mute" } }),
      );
      const later = yield* Effect.sync(() => here.sent().length).pipe(passing("2 hours"));
      yield* first.end;

      const second = yield* here.server();
      // It has called another one since, which is silent as well.
      second.held("bash", silently(go, { callId: CallId.make("a/1") }));
      yield* second.bench.takeUp;
      const restarted = yield* Effect.sync(() => here.sent().length).pipe(passing("2 hours"));
      yield* Deferred.succeed(go, undefined);
      yield* second.bench.settled;
      expect(told).toContain("call-1 printed nothing for");
      expect(muted).toMatch(/^call-1 goes on/);
      expect([later, restarted]).toEqual([0, 0]);
      expect(here.sent()).toMatchObject([{ state: "done", text: "done" }]);
    }),
);

it.effect("tells of a muted call all the same once it waits for what a person types", () =>
  Effect.gen(function* () {
    const here = yield* makeBenchHere;
    yield* here.show("a");
    const { held, left, bench } = yield* here.server();
    const [asks, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
    const script = held(
      "codemode",
      (input, call) =>
        Effect.andThen(
          Deferred.await(asks),
          silently(go, { callId: CallId.make("a/1"), command: "npm login", isInteractive: true })(input, call),
        ),
      { inBackground: true },
    );
    yield* Fiber.join(yield* begin(script, "a"));
    yield* callOf(left.toolFor(here.threadId), "mute", { input: { call: "call-1", do: "mute" } });
    yield* Deferred.succeed(asks, undefined);
    const sent = yield* Effect.sync(() => here.sent()).pipe(passing("1 second"));
    yield* Deferred.succeed(go, undefined);
    yield* bench.settled;
    expect(sent).toMatchObject([{ call: "call-1", state: "silent" }]);
    expect(sent[0]?.text).toContain("npm login");
  }),
);

it.effect("hides tokens in silence notices from a command inside a script", () =>
  Effect.gen(function* () {
    const here = yield* makeBenchHere;
    const { held, bench } = yield* here.server();
    const go = yield* Deferred.make<void>();
    const token = `ghp_${"x".repeat(36)}`;
    const run = silently(go, { callId: CallId.make("a/1"), command: `echo ${token}`, printed: token });
    const told = said(yield* Fiber.join(yield* begin(held("codemode", run), "a")));
    yield* Deferred.succeed(go, undefined);
    yield* bench.settled;
    expect(told).toContain("echo ***");
    expect(told).not.toContain(token);
  }),
);
