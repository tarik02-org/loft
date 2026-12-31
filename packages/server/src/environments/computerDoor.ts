import { ask } from "@loft/database/Store";
import type { WaitingComputer } from "@loft/domain/Computer";
import type { EnvironmentId } from "@loft/domain/Environment";
import { strangersName } from "@loft/domain/hiddenText";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import * as Digest from "effect/crypto/Digest";

import type { Arrival } from "./ComputerLinks.ts";
import { ComputerStore } from "./ComputerStore.ts";
import type { ComputerInvitation } from "./computerInvitation.ts";
import { codeOf } from "./linkWords.ts";
import type { Hello, ServerWord } from "./linkWords.ts";

/** Anybody may call. More than so many that nobody has allowed are sent away, or strangers could fill the memory. */
const MOST_WAITING = 20;

export type Decided = { readonly id: EnvironmentId } | { readonly refused: "denied" | "removed" | "outdated" };

interface Waiting {
  readonly computer: WaitingComputer;
  readonly decided: Deferred.Deferred<Decided>;
}

/** Who has called, by the public key. */
export interface Caller {
  readonly key: string;
  readonly hello: Hello;
  readonly address: string;
  /** What the computer has signed, of which both sides make the code. */
  readonly asked: { readonly server: string; readonly challenge: string };
}

/** Which computers are let in, and those that wait until somebody has said so. */
export const makeComputerDoor = Effect.fn("makeComputerDoor")(function* ({
  invitation,
  tell,
}: {
  readonly invitation: ComputerInvitation;
  readonly tell: Effect.Effect<void>;
}) {
  const store = yield* ComputerStore;
  const digest = yield* Digest.Digest;
  const arrivals = yield* Queue.unbounded<Arrival>();
  const waiting = new Map<string, Waiting>();
  /** Those that came with the word, until the store has them. Nobody is asked about these. */
  const arriving = new Map<string, Deferred.Deferred<Decided>>();

  /** Has it made an environment, as a person has invited it. */
  const arrive = Effect.fnUntraced(function* ({ key, hello: { name, system, arch } }: Caller) {
    const decided = yield* Deferred.make<Decided>();
    arriving.set(key, decided);
    yield* Queue.offer(arrivals, { _tag: "Invited", key, name: strangersName(name), system, arch });
    return yield* Effect.ensuring(
      Deferred.await(decided),
      Effect.sync(() => arriving.delete(key)),
    );
  });

  /** Shows it to people with its code until somebody has decided, or it is gone. */
  const wait = Effect.fnUntraced(function* (
    { key, hello: { name, system, arch }, asked }: Caller,
    say: (word: ServerWord) => void,
  ) {
    const one: Waiting = {
      computer: { key, name: strangersName(name), system, arch, code: yield* codeOf(digest, key, asked) },
      decided: yield* Deferred.make<Decided>(),
    };
    yield* Effect.acquireRelease(
      Effect.andThen(
        Effect.sync(() => waiting.set(key, one)),
        tell,
      ),
      () =>
        Effect.andThen(
          Effect.sync(() => {
            if (waiting.get(key) === one) {
              waiting.delete(key);
            }
          }),
          tell,
        ),
    );
    say({ type: "pair" });
    return yield* Deferred.await(one.decided);
  });

  return {
    /** What to say to it, once somebody knows. */
    decide: Effect.fnUntraced(function* (
      caller: Caller,
      say: (word: ServerWord) => void,
    ): Effect.fn.Return<Decided, never, Scope.Scope> {
      const { key, hello, address } = caller;
      const known = yield* ask(store.byKey(key));
      if (known !== undefined) {
        const { environmentId } = known;
        return environmentId === null ? { refused: "removed" as const } : { id: environmentId };
      }
      if (yield* invitation.spend(hello, key, address)) {
        return yield* arrive(caller);
      }
      if (waiting.size >= MOST_WAITING) {
        yield* Effect.logWarning("Too many computers wait to be allowed, and another one was sent away");
        return { refused: "denied" as const };
      }
      return yield* wait(caller, say);
    }),
    /** It lets agents see something of it for the first time. */
    hasFirstFolder: (id: EnvironmentId) => Queue.offer(arrivals, { _tag: "FirstFolder", id }),
    /** Waits for the next one. Each is told once. */
    arrival: Queue.take(arrivals),
    waiting: Effect.sync(() => [...waiting.values()].map(({ computer }) => computer)),
    allowed: (key: string, id: EnvironmentId) =>
      Effect.suspend(() => {
        const invitee = arriving.get(key);
        if (invitee !== undefined) {
          invitation.became(key, id);
          return Effect.asVoid(Deferred.succeed(invitee, { id }));
        }
        const one = waiting.get(key);
        // One that has gone meanwhile is known when it calls again.
        return one === undefined ? Effect.void : Effect.asVoid(Deferred.succeed(one.decided, { id }));
      }),
    deny: (key: string) =>
      Effect.suspend(() => {
        const decided = arriving.get(key) ?? waiting.get(key)?.decided;
        return decided === undefined ? Effect.void : Effect.asVoid(Deferred.succeed(decided, { refused: "denied" }));
      }),
  };
});
export type ComputerDoor = Effect.Success<ReturnType<typeof makeComputerDoor>>;
