import { CredentialRef } from "@loft/domain/Credential";
import { COMMIT } from "@loft/domain/KeyUse";
import type { KeyUse } from "@loft/domain/KeyUse";
import type { Answer } from "@loft/domain/Request";
import type { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";

import { makeAccessHere } from "./support/kits/accessHere.ts";
import type { AccessHere } from "./support/kits/accessHere.ts";
import { approved } from "./support/longer.ts";

// What a key of a command may sign. How a use is named, and what general words count for it, is in the domain.

const KEY = CredentialRef.make("loft/pier");
const [ONE, OTHER] = ["SHA256:one", "SHA256:other"];
/** Signing in to a host that has this key, which Loft knows by a name or by none. */
const signIn = (hostKey: string | null, host: string | null = null): KeyUse => ({
  _tag: "SignIn",
  user: "git",
  host,
  hostKey,
  via: [],
});
const sign = (namespace: string): KeyUse => ({ _tag: "Signature", namespace, via: [] });
const DECLINED: Answer = { _tag: "Declined" };

const harbour = Effect.gen(function* () {
  const here = yield* makeAccessHere();
  const zoneId = yield* here.zone;
  return { here, zoneId, id: yield* here.thread(yield* here.project({ zoneId }), { isAtWork: true }) };
});
const wanted = (use: KeyUse) => ({ ref: KEY, use, at: "nimbus", command: "git push" });
/** What the command is told where nobody is asked: nothing if it may. */
const told = Effect.fnUntraced(function* ({ checkKey }: AccessHere, id: ThreadId, use: KeyUse) {
  const leave = yield* Fiber.join(yield* checkKey(id, wanted(use)));
  return leave.isAllowed ? undefined : leave.why;
});
/** The same, where the person is asked and answers so. */
const answering = Effect.fnUntraced(function* (
  { checkKey, asked, answer }: AccessHere,
  id: ThreadId,
  use: KeyUse,
  given: Answer | "for good",
) {
  const waiting = yield* checkKey(id, wanted(use));
  const request = yield* Effect.fromNullishOr((yield* asked(id))[0]);
  yield* answer(request, given === "for good" ? yield* approved(request) : given);
  const leave = yield* Fiber.join(waiting);
  return { ask: request.ask, why: leave.isAllowed ? undefined : leave.why };
});

it.effect("asks by the host that a command signs in to, and holds an answer for that host alone", () =>
  Effect.gen(function* () {
    const { here, id } = yield* harbour;
    const first = yield* answering(here, id, signIn(ONE), "for good");
    expect(first).toMatchObject({
      why: undefined,
      ask: {
        action: { kind: "credential.use", detail: "git push" },
        key: { ref: KEY, use: signIn(ONE), at: "nimbus" },
      },
    });
    // By what the host has proven, and not by an address that the command gave.
    expect((yield* here.byHand.list).map(({ thing }) => thing)).toEqual([
      { _tag: "Credential", ref: KEY, place: `git@${ONE}` },
    ]);
    expect(yield* told(here, id, signIn(ONE))).toBeUndefined();
    const other = yield* answering(here, id, signIn(OTHER), { _tag: "Declined", note: "Not there" });
    expect(other.why).toContain("Not there");
    // What was signed, and not that a command had the key.
    expect(here.uses.get(KEY)).toEqual([`nimbus, git@${ONE}`, `nimbus, git@${ONE}`]);
  }),
);

it.effect("can be allowed for good only where the host has proven who it is", () =>
  Effect.gen(function* () {
    const { here, id } = yield* harbour;
    const { ask } = yield* answering(here, id, signIn(null), DECLINED);
    expect(ask).toMatchObject({ asked: { steps: [] } });
  }),
);

it.effect("asks for a host that Loft does not know, also where the key may be used", () =>
  Effect.gen(function* () {
    const { here, zoneId, id } = yield* harbour;
    yield* here.say({ _tag: "Zone", zoneId }, { thing: { _tag: "Credential", ref: KEY }, word: "allow" });
    expect(yield* told(here, id, signIn(ONE, "forge.example"))).toBeUndefined();
    expect((yield* answering(here, id, signIn(ONE), DECLINED)).why).toContain("declined");
  }),
);

it.effect("goes by what is said of a host that Loft knows by its name", () =>
  Effect.gen(function* () {
    const { here, zoneId, id } = yield* harbour;
    const use = signIn(ONE, "forge.example");
    const says = (word: "allow" | "never") =>
      here.say({ _tag: "Zone", zoneId }, { thing: { _tag: "Credential", ref: KEY, place: "git@forge.example" }, word });
    yield* answering(here, id, use, DECLINED);
    yield* says("allow");
    expect(yield* told(here, id, use)).toBeUndefined();
    yield* says("never");
    expect(yield* told(here, id, use)).toContain("settings do not allow this");
    const call = { threadId: id, callId: yield* here.call };
    expect((yield* here.access.evaluate(call, { _tag: "Key", ref: KEY, use })).word).toBe("never");
    expect((yield* here.access.evaluate(call, { _tag: "Key", ref: KEY, use: signIn(OTHER) })).word).not.toBe("never");
  }),
);

it.effect("signs commits without asking, and files only with leave", () =>
  Effect.gen(function* () {
    const { here, zoneId, id } = yield* harbour;
    const call = { threadId: id, callId: yield* here.call };
    expect(yield* told(here, id, sign("git"))).toBeUndefined();
    expect((yield* here.access.evaluate(call, { _tag: "Key", ref: KEY, use: COMMIT })).word).toBe("allow");
    expect(yield* answering(here, id, sign("file"), DECLINED)).toMatchObject({
      ask: { key: { use: { namespace: "file" } } },
      why: expect.stringContaining("declined"),
    });
    yield* here.say({ _tag: "Zone", zoneId }, { thing: { _tag: "Credential", ref: KEY }, word: "never" });
    expect(yield* told(here, id, sign("git"))).toContain("settings do not allow this");
    expect((yield* here.access.evaluate(call, { _tag: "Key", ref: KEY, use: COMMIT })).word).toBe("never");
    expect((yield* here.access.evaluate(call, { _tag: "KeyPolicy", ref: KEY })).refusal).toContain(
      "settings do not allow this",
    );
  }),
);

it.effect("needs no other leave for a key that the person gave to the thread, but for whoever else writes to it", () =>
  Effect.gen(function* () {
    const { here, id } = yield* harbour;
    yield* here.give(id, KEY);
    expect(yield* told(here, id, signIn(ONE))).toBeUndefined();
    yield* here.isWrittenTo(id, yield* here.outsider(null));
    const { why } = yield* answering(here, id, signIn(ONE), DECLINED);
    expect(why).toContain("declined");
  }),
);

it.effect("lets a command try once more where the host may have hung up before the person said yes", () =>
  Effect.gen(function* () {
    const { here, id } = yield* harbour;
    const late = Effect.fnUntraced(function* (use: KeyUse, waits: "20 seconds" | "40 seconds") {
      const waiting = yield* here.checkKey(id, wanted(use));
      const [request] = yield* here.asked(id);
      yield* TestClock.adjust(waits);
      yield* here.answer(request, { _tag: "Approved" });
      yield* Fiber.join(waiting);
    });
    yield* late(signIn(ONE), "40 seconds");
    expect(yield* told(here, id, signIn(ONE))).toBeUndefined();
    // It was good for one more try, there alone, and for a while.
    yield* answering(here, id, signIn(ONE), DECLINED);
    yield* late(signIn(ONE), "40 seconds");
    yield* answering(here, id, signIn(OTHER), DECLINED);
    yield* TestClock.adjust("10 minutes");
    yield* answering(here, id, signIn(ONE), DECLINED);
    // Who was answered in time has signed in, and a signature waits for as long as it takes.
    yield* late(signIn(ONE), "20 seconds");
    yield* answering(here, id, signIn(ONE), DECLINED);
    yield* late(sign("file"), "40 seconds");
    expect((yield* answering(here, id, sign("file"), DECLINED)).why).toContain("declined");
  }),
);
