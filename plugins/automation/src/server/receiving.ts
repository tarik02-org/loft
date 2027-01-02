import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import type { HookAddress, HookAnswer, HookRequest, Shows } from "@loft/plugin/server/Hook";
import { Keychain } from "@loft/plugin/server/Keychain";
import { Work } from "@loft/plugin/server/Work";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { isSameTrigger, refusedBy } from "../Automation.ts";
import type { AutomationId, Run, Trigger } from "../Automation.ts";
import { AutomationStore } from "./AutomationStore.ts";
import type { StoredAutomation } from "./AutomationStore.ts";
import type { Pausing } from "./pausing.ts";
import type { Message, Performing } from "./performing.ts";

/** How often requests make one run in an hour, or things that come in, and how many messages a thread may have waiting from one. */
export const RUNS_PER_HOUR = 60;
export const MOST_WAITING = 20;
/** The most characters of a request's body that an agent gets at once. */
export const WHOLE_BODY = 8000;

const decodeBody = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));

/** By which services tell a request that they send again from another one. */
const DELIVERY_HEADERS = ["x-github-delivery", "x-gitlab-event-uuid", "webhook-id", "idempotency-key"];
/** What an agent may want to know of a request; none of them says who may send one. */
const TOLD_HEADERS = ["user-agent", "x-github-event", "x-gitlab-event", "x-event-key"];
/** Before what a run for a request is for. */
const REQUEST = "request:";

type ByRequest = Extract<Trigger, { readonly _tag: "Request" }>;

const IGNORED: HookAnswer = { _tag: "Ignored" };
const UNREADABLE: HookAnswer = { _tag: "Unreadable" };
const TOO_MANY: HookAnswer = { _tag: "TooMany" };
/** Also for one that was sent again, and had run before. */
const taken = ({ id, state }: Run): HookAnswer => ({ _tag: "Taken", told: { run: id, state } });

/** What a request has to show, with the secret of the automation. */
export const makeShown = Effect.fn("makeShown")(function* () {
  const store = yield* AutomationStore;
  const { open } = yield* Keychain;
  return Effect.fnUntraced(function* (id: AutomationId, { proof }: ByRequest) {
    if (proof === null) {
      return { _tag: "Address" } satisfies Shows;
    }
    const sealed = yield* ask(store.secret(id));
    const secret = sealed === null ? Option.none() : yield* open(id, sealed);
    return { _tag: "Proof", proof, secret } satisfies Shows;
  });
});

/** Answers requests to the addresses of automations, once they have shown who they are from. */
export const makeReceiving = Effect.fn("makeReceiving")(function* (
  { waitingIn, perform, isPlaced }: Performing,
  { passes }: Pick<Pausing, "passes">,
) {
  const store = yield* AutomationStore;
  const work = yield* Work;
  const random = yield* SecureRandom.SecureRandom;
  const atomically = yield* makeAtomically();
  const shownBy = yield* makeShown();

  /** What a request gets that makes nothing run: it was sent before, or there are too many. */
  const answerWithout = Effect.fnUntraced(function* ({ id, destination }: StoredAutomation, key: string) {
    const before = yield* store.run(id, key);
    if (before !== undefined) {
      return taken(before);
    }
    const isFull = destination._tag === "Thread" && (yield* waitingIn(id, destination.threadId)) >= MOST_WAITING;
    return isFull || (yield* store.countLately(id, REQUEST)) >= RUNS_PER_HOUR ? TOO_MANY : undefined;
  });

  const answerOnce = Effect.fnUntraced(function* (
    automation: StoredAutomation,
    key: string,
    message: Omit<Message, "text">,
  ) {
    // One at a time, so that what was sent twice at once runs once, and none slips past the limit.
    yield* store.lock(automation.id);
    // Its body may have taken a while. It has shown what was wanted then, and passed the filters of then.
    const now = yield* Effect.orDie(store.get(automation.id));
    if (now === undefined || !now.isOn || !isSameTrigger(now.trigger, automation.trigger)) {
      return IGNORED;
    }
    return (yield* answerWithout(now, key)) ?? taken(yield* perform(now, key, { ...message, text: now.prompt }));
  });

  const answer = Effect.fnUntraced(function* (
    automation: StoredAutomation,
    { filters }: ByRequest,
    { headers, query, body: bytes }: HookRequest,
  ) {
    const text = new TextDecoder().decode(bytes);
    const body = text.trim() === "" ? Option.some(null) : decodeBody(text);
    if (Option.isNone(body)) {
      return UNREADABLE;
    }
    if (!automation.isOn || refusedBy(filters, { headers, query, body: body.value }) !== undefined) {
      return IGNORED;
    }
    if (yield* ask(Effect.orDie(passes(automation, yield* Clock.currentTimeMillis, 1)))) {
      return IGNORED;
    }
    const delivery = DELIVERY_HEADERS.map((name) => headers[name]).find(
      (value) => value !== undefined && value.trim() !== "",
    );
    const key = `${REQUEST}${delivery ?? (yield* random.uuidV4())}`;
    const isCut = text.length > WHOLE_BODY;
    const send = Effect.gen(function* () {
      const file = { name: "request.json", mimeType: "application/json", bytes };
      const message: Omit<Message, "text"> = {
        request: {
          headers: Object.fromEntries(
            TOLD_HEADERS.flatMap((name) => (headers[name] === undefined ? [] : [[name, headers[name]]])),
          ),
          body: Excerpt.clip(text, WHOLE_BODY),
          isCut,
        },
        // If it is not sent, it is forgotten after a while.
        ...(isCut ? { file: yield* Effect.result(work.keep(file)) } : {}),
      };
      return yield* orDieAway(atomically(answerOnce(automation, key, message)));
    });
    // Asked before its body is stored, or the limit would hold back everything but what fills the disk.
    return (isCut ? yield* ask(answerWithout(automation, key)) : undefined) ?? (yield* send);
  });

  return Effect.fnUntraced(function* (key: string): Effect.fn.Return<HookAddress | undefined> {
    // For who sends it, one that is broken is not one that is not there: it may be tried again.
    const automation = yield* Effect.orDie(ask(store.withKey(key)));
    if (automation?.trigger._tag !== "Request" || !(yield* isPlaced(automation))) {
      return undefined;
    }
    const { trigger } = automation;
    return {
      shows: yield* shownBy(automation.id, trigger),
      receive: Effect.fn("Automations.receive")(function* (request) {
        const said = yield* answer(automation, trigger, request);
        // Whoever sends them has the right secret again, and is not too fast.
        yield* automation.refused === null || said === TOO_MANY ? Effect.void : ask(store.forgetRefused(automation.id));
        return said;
      }),
      refused: (refusals) => ask(store.addRefused(automation.id, refusals)),
    };
  });
});
