import type { CredentialAsk } from "@loft/domain/CredentialAsk";
import { CredentialRef, credentialRefOf } from "@loft/domain/Credential";
import type { NewValue } from "@loft/domain/Keychain";
import type { SentCredential } from "@loft/domain/MessageCredential";
import type { ProjectId } from "@loft/domain/Project";
import type { Answer, RequestId } from "@loft/domain/Request";
import type { ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import { threadOf } from "@loft/domain/testing/threads";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { givenBefore } from "../src/access/givenBefore.ts";
import { Requests } from "../src/access/Requests.ts";
import { answerRequest } from "../src/actions/answerRequest.ts";
import { makeOffered } from "../src/credentials/offered.ts";
import { asking, comesTo } from "./support/kits/accessHere.ts";
import { makeKeychainHere } from "./support/kits/keychainHere.ts";
import { ofCredential } from "./support/policies.ts";

type New = Extract<SentCredential, { readonly _tag: "New" }>;
const entered = (
  name: string,
  zones: New["zones"] = null,
  value: NewValue = { _tag: "Secret", value: "a value" },
): New => ({ _tag: "New", name, value, zones });
const refOf = ({ name }: New) => credentialRefOf(name);
const given = (one: New): Answer => ({ _tag: "Given", ref: refOf(one) });
const stored = (one: New): SentCredential => ({ _tag: "Stored", ref: refOf(one) });
const HIDDEN = Redacted.make("a value");
const NAMED = { service: "GitHub" };

/** What a person gives to threads, and answers to those that ask. */
const makeHere = Effect.gen(function* () {
  const here = yield* makeKeychainHere;
  const { context, credentials, grants } = here;
  const requests = Context.get(context, Requests);
  const offeredTo = yield* Effect.provideContext(makeOffered(), context);
  return {
    ...here,
    refs: Effect.map(credentials.list, (all) => all.map(({ ref }) => ref)),
    /** Gives them with a message to a thread, as it is where that is. */
    giveTo: (id: ThreadId, ...sent: ReadonlyArray<SentCredential>) =>
      Effect.gen(function* () {
        const { projectIds } = yield* Effect.fromNullishOr(here.threads.get(id));
        const own = yield* Effect.fromNullishOr(projectIds.at(-1));
        return yield* grants.give(threadOf(id, { projectId: own }), sent);
      }),
    /** What the agent of a thread is told of. */
    offered: (id: ThreadId, own: ProjectId) =>
      Effect.map(offeredTo(id, own), (all) => all.map(({ ref, isGiven }) => [ref, isGiven])),
    here: (id: ThreadId) => Effect.map(grants.here(id), (all) => [...all]),
    /** Has the agent of a thread ask for a credential; the request that the person sees. */
    askedIn: Effect.fnUntraced(function* (id: ThreadId, more: Partial<CredentialAsk> = NAMED) {
      const ask: CredentialAsk = { _tag: "Credential", kind: "secret", purpose: "To publish the release", ...more };
      yield* Effect.forkChild(requests.ask({ threadId: id, callId: yield* here.call, key: "", ask }), {
        startImmediately: true,
      });
      return yield* Effect.fromNullishOr((yield* here.asked(id))[0]);
    }),
    answered: (id: RequestId) => Effect.map(requests.get(id), ({ answer }) => answer),
    answerWith: (id: RequestId, answer: Answer, ...sent: ReadonlyArray<SentCredential>) =>
      Effect.provideContext(answerRequest(id, answer, { credentials: sent }), context),
    before: (id: RequestId) => Effect.provideContext(givenBefore(id), context),
  };
});

it.effect("gives a thread what a person has entered for it, which no other has", () =>
  Effect.gen(function* () {
    const { giveTo, here, threadId, thread, projectId, credentials } = yield* makeHere;
    const [child, beside] = [yield* thread(projectId, { parentId: threadId }), yield* thread(projectId)];
    const one = entered("only-here");
    expect(yield* giveTo(threadId, one, stored(one))).toEqual([{ ref: refOf(one), kind: "secret" }]);
    expect([yield* here(threadId), yield* here(child), yield* here(beside)]).toEqual([[refOf(one)], [refOf(one)], []]);
    expect(yield* credentials.list).toMatchObject([{ ref: refOf(one), threadId, zones: NO_ZONE }]);
    // Whoever knows its name says no more than of one that is not there.
    expect(yield* Effect.flip(giveTo(beside, stored(one)))).toMatchObject({ _tag: "NotFound", entity: "Credential" });
  }),
);

it.effect("offers a thread what its zone has, and nothing of another one", () =>
  Effect.gen(function* () {
    const { credentials, giveTo, offered, project, projectId, thread, threadId, zone, zoneId } = yield* makeHere;
    const other = yield* zone;
    const keep = (name: string, zoneIds: ReadonlyArray<ZoneId>) =>
      credentials.create(
        { ref: credentialRefOf(name), description: "", zones: onlyIn(...zoneIds) },
        { _tag: "Secret", value: HIDDEN },
      );
    yield* keep("of-both", [zoneId, other]);
    yield* keep("of-mine", [zoneId]);
    yield* keep("of-nowhere", []);
    yield* keep("of-other", [other]);
    yield* giveTo(threadId, entered("only-here"));
    expect(yield* offered(threadId, projectId)).toEqual([
      ["loft/of-both", false],
      ["loft/of-mine", false],
      ["loft/only-here", true],
    ]);
    const beside = yield* thread(projectId);
    expect(yield* offered(beside, projectId)).toEqual([
      ["loft/of-both", false],
      ["loft/of-mine", false],
    ]);
    const elsewhere = yield* project({ zoneId: other });
    expect(yield* offered(yield* thread(elsewhere), elsewhere)).toEqual([
      ["loft/of-both", false],
      ["loft/of-other", false],
    ]);
  }),
);

it.effect("keeps no new one over another that has its name", () =>
  Effect.gen(function* () {
    const { giveTo, here, threadId, threadIn, credentials } = yield* makeHere;
    const one = entered("taken");
    yield* giveTo(threadId, one);
    const other = yield* threadIn();
    const again = entered("taken", null, { _tag: "Secret", value: "another value" });
    expect(yield* Effect.flip(giveTo(other, again))).toMatchObject({ reason: "NameTaken" });
    expect(yield* credentials.read(refOf(one))).toMatchObject({ value: Redacted.make("a value") });
    expect(yield* here(other)).toEqual([]);
  }),
);

it.effect("gives nothing that the zone of the conversation does not have", () =>
  Effect.gen(function* () {
    const { giveTo, here, threadId, threadIn, zone, zoneId } = yield* makeHere;
    const other = yield* zone;
    const [theirs, ofBoth] = [entered("theirs", onlyIn(other)), entered("of-both", onlyIn(other, zoneId))];
    const holder = yield* threadIn(other);
    yield* giveTo(holder, theirs, ofBoth);
    expect(yield* Effect.flip(giveTo(threadId, stored(theirs)))).toMatchObject({ reason: "OutsideZone" });
    expect(yield* here(threadId)).toEqual([]);
    yield* giveTo(threadId, stored(ofBoth));
    expect(yield* here(threadId)).toEqual([refOf(ofBoth)]);
  }),
);

it.effect("gives nothing that a policy denies", () =>
  Effect.gen(function* () {
    const { giveTo, here, say, threadId, zoneId } = yield* makeHere;
    yield* say({ _tag: "Zone", zoneId }, ofCredential("loft/*", "never"));
    expect(yield* Effect.flip(giveTo(threadId, entered("denied")))).toMatchObject({ reason: "TurnedOff" });
    expect(yield* here(threadId)).toEqual([]);
  }),
);

it.effect("has the agent ask again once it is taken back, and deletes what was only for the conversation", () =>
  Effect.gen(function* () {
    const access = yield* makeHere;
    const { giveTo, grants, refs, threadId, zoneId } = access;
    const [kept, only] = [entered("kept", onlyIn(zoneId)), entered("only")];
    yield* giveTo(threadId, kept, only);
    const use = { kind: "credential.use", target: refOf(kept), detail: "" } as const;
    expect(yield* comesTo(access, threadId, use)).toBe("may");
    // To use it is all that was allowed.
    const reveal = { kind: "credential.reveal", target: refOf(kept), detail: "" } as const;
    expect((yield* asking(access, threadId, reveal)).request.ask).toMatchObject({ action: reveal });
    yield* grants.takeBack(threadId, refOf(kept));
    yield* grants.takeBack(threadId, refOf(only));
    expect(yield* refs).toEqual([refOf(kept)]);
    expect((yield* asking(access, threadId, use)).request.ask).toMatchObject({ action: use });
  }),
);

it.effect("keeps for good what was only for a conversation, where a person says so", () =>
  Effect.gen(function* () {
    const { giveTo, grants, here, credentials, threadId, zoneId } = yield* makeHere;
    const one = entered("for-good");
    yield* giveTo(threadId, one);
    yield* grants.keep(refOf(one), { description: "Reads issues", zones: onlyIn(zoneId) });
    expect(yield* credentials.list).toMatchObject([
      { description: "Reads issues", zones: onlyIn(zoneId), threadId: null },
    ]);
    expect(yield* here(threadId)).toEqual([refOf(one)]);
    // It is in the keychain from then on, and stays there.
    yield* grants.takeBack(threadId, refOf(one));
    expect(yield* credentials.list).toHaveLength(1);
  }),
);

it.effect("takes the same answer twice as once, and no other one after it", () =>
  Effect.gen(function* () {
    const { askedIn, answered, answerWith, here, threadId } = yield* makeHere;
    const { id } = yield* askedIn(threadId);
    const [token, other] = [entered("token"), entered("other")];
    yield* answerWith(id, given(token), token);
    yield* answerWith(id, given(token), token);
    expect(yield* answered(id)).toEqual(given(token));
    expect(yield* here(threadId)).toEqual([refOf(token)]);
    expect(yield* Effect.flip(answerWith(id, given(other), other))).toMatchObject({ reason: "Answered" });
    expect(yield* answered(id)).toEqual(given(token));
  }),
);

it.effect("takes no name without a credential, none of another kind, and none for another question", () =>
  Effect.gen(function* () {
    const { askedIn, answered, answerWith, threadId } = yield* makeHere;
    const { id } = yield* askedIn(threadId);
    const [one, other] = [entered("one"), entered("other")];
    const key = entered("key", null, { _tag: "NewSsh" });
    const refused = [
      yield* Effect.flip(answerWith(id, given(one))),
      yield* Effect.flip(answerWith(id, given(one), other)),
      yield* Effect.flip(answerWith(id, given(one), one, other)),
      yield* Effect.flip(answerWith(id, given(key), key)),
      yield* Effect.flip(answerWith(id, { _tag: "Approved" })),
      yield* Effect.flip(answerWith(id, { _tag: "Declined" }, one)),
    ];
    expect(refused).toMatchObject(refused.map(() => ({ _tag: "Rejected", reason: "Invalid" })));
    expect(yield* answered(id)).toBeNull();
  }),
);

it.effect("goes on asking where what came with the answer may not be given", () =>
  Effect.gen(function* () {
    const { askedIn, answered, answerWith, giveTo, threadId, threadIn, zone } = yield* makeHere;
    const other = yield* zone;
    const theirs = entered("theirs", onlyIn(other));
    yield* giveTo(yield* threadIn(other), theirs);
    const { id } = yield* askedIn(threadId);
    expect(yield* Effect.flip(answerWith(id, given(theirs), stored(theirs)))).toMatchObject({ reason: "OutsideZone" });
    expect(yield* answered(id)).toBeNull();
  }),
);

it.effect("gives it to the subagent that asked, whose question is with its parent", () =>
  Effect.gen(function* () {
    const { asked, askedIn, answerWith, here, projectId, thread, threadId } = yield* makeHere;
    const child = yield* thread(projectId, { parentId: threadId });
    const { id } = yield* askedIn(child);
    expect(yield* asked(threadId)).toMatchObject([{ id, threadId: child }]);
    const one = entered("for-child");
    yield* answerWith(id, given(one), one);
    expect([yield* here(child), yield* here(threadId)]).toEqual([[refOf(one)], []]);
  }),
);

it.effect("knows what was given to who asked for the same, the last one first, and not for something else", () =>
  Effect.gen(function* () {
    const { askedIn, answerWith, before, threadIn } = yield* makeHere;
    const answered = Effect.fnUntraced(function* (name: string, more: Partial<CredentialAsk>) {
      const { id } = yield* askedIn(yield* threadIn(), more);
      const one = entered(name);
      yield* answerWith(id, given(one), one);
    });
    yield* answered("first", { service: "Harbor" });
    yield* answered("second", { service: "harbor" });
    yield* answered("elsewhere", { service: "Quay" });
    const again = yield* askedIn(yield* threadIn(), { address: "https://harbor.example.com/api" });
    expect(yield* before(again.id)).toEqual([CredentialRef.make("loft/second"), CredentialRef.make("loft/first")]);
    const other = yield* askedIn(yield* threadIn(), { service: "GitLab" });
    expect(yield* before(other.id)).toEqual([]);
  }),
);
