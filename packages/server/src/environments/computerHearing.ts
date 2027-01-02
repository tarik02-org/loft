import { ask } from "@loft/database/Store";
import type { EnvironmentId } from "@loft/domain/Environment";
import { showHidden } from "@loft/domain/hiddenText";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Schema from "effect/Schema";

import type { ComputerDoor } from "./computerDoor.ts";
import type { ComputerStore } from "./ComputerStore.ts";
import { ProgramWord, unframed } from "./linkWords.ts";
import type { NextKey } from "./linkWords.ts";
import type { Known, Link } from "./openComputers.ts";

/** A piece of a file, so that beats and commands get through beside it. */
const PIECE = 256 * 1024;

/** What a computer says goes to people in one line, however much it is. */
export const plainProblem = (text: string): string => Excerpt.line(Excerpt.start(showHidden(text), LONGEST_PROBLEM));
const LONGEST_PROBLEM = 500;

const decodeWord = Schema.decodeUnknownOption(Schema.fromJsonString(ProgramWord));
type Said<Type extends ProgramWord["type"]> = Extract<ProgramWord, { readonly type: Type }>;

/** Takes what a computer says. What it says of itself counts once it is `letIn`. */
export const makeComputerHearing = (
  known: Known,
  link: Link,
  {
    door,
    sendFile,
    store,
    renew,
    tell,
    scope,
  }: {
    readonly sendFile: (bytes: Uint8Array) => Effect.Effect<void>;
    readonly door: Pick<ComputerDoor, "hasFirstFolder">;
    readonly store: ComputerStore["Service"];
    /** Has it known by the next key, if that is really its own. */
    readonly renew: (next: NextKey) => Effect.Effect<void>;
    readonly tell: Effect.Effect<void>;
    /** As long as the connection. */
    readonly scope: Scope.Scope;
  },
) => {
  let id: EnvironmentId | undefined;
  // All files go through one channel, where their pieces must not mix.
  const inTurn = Semaphore.makeUnsafe(1);

  const send = Effect.fnUntraced(
    function* (sha256: string, bytes: Uint8Array) {
      link.say({ type: "file", sha256, size: bytes.length });
      for (let at = 0; at < bytes.length; at += PIECE) {
        yield* sendFile(bytes.subarray(at, at + PIECE));
      }
    },
    (sending) => Semaphore.withPermits(inTurn, 1)(sending),
  );
  /** Ends what waits for a daemon that Loft can't get. The computer asks only once, so it is sent with the next one that wants it. */
  const giveUp = (sha256: string, why: string) =>
    Effect.sync(() => {
      link.owed = handOver(sha256);
      for (const channel of link.unheard) {
        const events = link.channels.get(channel);
        link.channels.delete(channel);
        link.say({ type: "close", id: channel });
        events?.end(why);
      }
      link.unheard.clear();
    });
  /** Beside all else, as Loft may have to get it first. */
  const handOver = (sha256: string): Effect.Effect<void> =>
    Effect.suspend(() => {
      const { daemon, newer } = link;
      const bytes = sha256 === newer?.sha256 ? newer.bytes : sha256 === daemon?.hash ? daemon.bytes : undefined;
      return bytes === undefined
        ? Effect.void
        : bytes.pipe(
            Effect.flatMap((all) => send(sha256, all)),
            Effect.catchTag("SetupFailed", ({ detail }) => giveUp(sha256, detail)),
            Effect.forkIn(scope),
            Effect.asVoid,
          );
    });
  const closed = Effect.fnUntraced(function* (word: Said<"closed">) {
    const { id: channel, reason } = word;
    if (link.ports?.has(channel) === true) {
      yield* link.ports.closed(word);
      return;
    }
    const events = link.channels.get(channel);
    link.channels.delete(channel);
    link.unheard.delete(channel);
    events?.end(
      reason === "paused"
        ? "it was paused at the computer"
        : reason === "trouble"
          ? "nothing can be started at the computer, which says why"
          : "Pi's daemon there has ended",
    );
  });
  const noteState = Effect.fnUntraced(function* ({ paused, trouble, rules, tickets = [] }: Said<"state">) {
    link.isPaused = paused !== undefined;
    link.besides = tickets.filter(({ waits }) => waits).map(({ path }) => path);
    if (id === undefined) {
      return;
    }
    const before = yield* ask(store.byKey(known.key));
    yield* ask(store.say(known.key, { paused: paused ?? null, trouble: trouble ?? null, rules, tickets }));
    if ((before?.rules?.folders ?? []).length === 0 && rules.folders.length > 0) {
      yield* door.hasFirstFolder(id);
    }
  });
  const leave = Effect.suspend(() =>
    id === undefined ? Effect.void : Effect.andThen(ask(store.leave(known.key)), link.end),
  );

  return {
    letIn: (as: EnvironmentId): void => {
      id = as;
    },
    hear: Effect.fnUntraced(function* (message: string | Uint8Array) {
      if (typeof message !== "string") {
        const found = unframed(message);
        if (found !== undefined) {
          link.unheard.delete(found.id);
          link.channels.get(found.id)?.data(found.bytes);
          yield* link.ports?.data(found.id, found.bytes) ?? Effect.void;
        }
        return;
      }
      const word = Option.getOrUndefined(decodeWord(message));
      switch (word?.type) {
        case "beat":
          link.say({ type: "beat" });
          return;
        case "need":
          yield* handOver(word.sha256);
          return;
        case "closed":
          yield* closed(word);
          return;
        case "opened":
        case "ended":
        case "taken":
          yield* link.ports?.hear(word) ?? Effect.void;
          return;
        case "measured":
          yield* link.vitals?.heard(word.vitals) ?? Effect.void;
          return;
        case "state":
          yield* noteState(word);
          return;
        case "notUpdated":
          yield* Effect.andThen(ask(store.notUpdated(known.key, plainProblem(word.reason))), tell);
          return;
        case "nextKey":
          yield* id === undefined ? Effect.void : renew(word);
          return;
        case "removed":
          yield* leave;
          return;
        // It has said that already. A newer program may say more, which is passed over.
        case "hello":
        case undefined:
      }
    }),
  };
};
