import type { Transport, TransportEvents } from "@earendil-works/pi-env";
import { ask } from "@loft/database/Store";
import type { Environment, EnvironmentId } from "@loft/domain/Environment";
import * as Duration from "effect/Duration";
import type { HostPort } from "@loft/plugin/server/PortConnection";
import type { Vitals } from "@loft/domain/Vitals";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Stream from "effect/Stream";

import { Changes } from "../changes/Changes.ts";

import type { ComputerDaemon } from "./computerDaemon.ts";
import { ComputerStore } from "./ComputerStore.ts";
import type { ComputerUpdates } from "./computerUpdates.ts";
import { unavailable } from "./failures.ts";
import type { makeLinkPorts } from "./linkPorts.ts";
import type { makeLinkVitals } from "./linkVitals.ts";
import { FILE } from "./linkWords.ts";
import type { RunningWord, ServerWord } from "./linkWords.ts";
import type { SignedProgram } from "./ProgramFiles.ts";

/** So long one that was removed has to go by itself, with all that it has to take away there. */
const FAREWELL = Duration.seconds(5);

const IS_ASLEEP = "it is asleep, off or without a network";
const OLDER_LINK = "it needs a newer Loft Link";

/** By which key Loft knows a computer, which can become another one while that is connected. */
export interface Known {
  key: string;
}

/** The connection to one computer, whoever it is, with all that goes over it. */
export interface Link {
  readonly say: (word: ServerWord) => void;
  readonly send: (channel: number, bytes: Uint8Array) => void;
  readonly end: Effect.Effect<void>;
  /** Of Pi's daemons there, by the numbers of their channels. */
  readonly channels: Map<number, TransportEvents>;
  /** Of these, the ones that nothing has come from yet: the computer may not have the daemon. */
  readonly unheard: Set<number>;
  /** Sends the daemon that the computer has asked for, and that Loft couldn't get then. */
  owed: Effect.Effect<void> | undefined;
  /** Nothing if it cannot reach any. */
  readonly ports: ReturnType<typeof makeLinkPorts> | undefined;
  /** Whether it can reach other hosts from there. */
  readonly reaches: boolean;
  /** What stands before a command there that is to leave nothing. Nothing if there can be none. */
  readonly traceless: ReadonlyArray<string> | undefined;
  /** The home folder of its person, if it says so. */
  readonly home: string | undefined;
  /** Nothing if it cannot say how it does. */
  readonly vitals: ReturnType<typeof makeLinkVitals> | undefined;
  /** Nothing if there is none for it. */
  readonly daemon: ComputerDaemon | undefined;
  last: number;
  isPaused: boolean;
  /** What agents may read there that its sandbox does not see yet. */
  besides: ReadonlyArray<string>;
  /** What somebody wants it to have in the place of its own, once it was told. */
  newer?: SignedProgram;
  /** When that was asked for, so that it is told once of each. */
  offeredAt?: number | null;
  /** What it was told last. */
  running?: RunningWord["commands"];
}
export const newLink = (
  given: Pick<Link, "say" | "send" | "end" | "ports" | "reaches" | "traceless" | "home" | "vitals" | "daemon">,
): Link => ({
  ...given,
  channels: new Map(),
  unheard: new Set(),
  owed: undefined,
  last: FILE,
  isPaused: false,
  besides: [],
});

const endAll = Effect.fnUntraced(function* ({ channels, ports }: Link, reason: string) {
  for (const events of channels.values()) {
    events.end(reason);
  }
  channels.clear();
  yield* ports?.endAll(reason) ?? Effect.void;
});

/** The computers that are let in and there now. */
export const makeOpenComputers = Effect.fn("makeOpenComputers")(function* (
  tell: Effect.Effect<void>,
  updates: Pick<ComputerUpdates, "offer">,
) {
  const store = yield* ComputerStore;
  /** Of one that has called again before its old connection was known to be over, the newer. */
  const links = new Map<EnvironmentId, Link>();
  const own = yield* Effect.scope;

  /**
   * Sends away those that were removed. Nothing goes through them any more from here on, whatever they do: whoever has a
   * copy of a key does not go when they are told to, so it is Loft that hangs up.
   */
  const dismiss = Effect.gen(function* () {
    const asked = [...links.keys()];
    const still = yield* ask(store.still(asked));
    // Not of those that have come meanwhile: nobody was asked about them.
    for (const id of asked) {
      const link = links.get(id);
      if (link !== undefined && !still.has(id)) {
        links.delete(id);
        yield* endAll(link, "the computer was removed");
        link.say({ type: "remove" });
        yield* link.end.pipe(Effect.delay(FAREWELL), Effect.forkIn(own));
        yield* tell;
      }
    }
  });
  const offerAll = Effect.suspend(() =>
    Effect.forEach([...links], ([id, link]) => updates.offer(id, link), { discard: true }),
  );
  // Whichever server was asked for it, the database tells all of them.
  yield* (yield* Changes).topics.pipe(
    Stream.filter((news) => news.some((one) => (typeof one === "string" ? one : one.topic) === "computers")),
    // BOUNDARY: A failed refresh must not stop the listener from revoking access on later changes.
    Stream.runForEach(() => Effect.ignoreCause(Effect.andThen(dismiss, offerAll), { log: true })),
    Effect.forkIn(own),
  );

  const check = Effect.fnUntraced(function* (
    environment: Pick<Environment, "id" | "name">,
    options?: { readonly evenIfPaused?: boolean },
  ) {
    const link = links.get(environment.id);
    if (link === undefined) {
      const record = yield* ask(store.get(environment.id));
      return yield* record === undefined || record.hasLeft
        ? unavailable(environment, "Gone", "it was removed at the computer")
        : unavailable(environment, "Away", IS_ASLEEP);
    }
    if (link.isPaused && options?.evenIfPaused !== true) {
      return yield* unavailable(environment, "Away", "a person has paused it");
    }
    return undefined;
  });
  const present = Effect.fnUntraced(function* (environment: Pick<Environment, "id" | "name">) {
    yield* check(environment);
    return links.get(environment.id) ?? (yield* unavailable(environment, "Away", IS_ASLEEP));
  });

  return {
    /** Lets it in until the scope closes, in the place of the connection that it had before. */
    enter: Effect.fnUntraced(function* (id: EnvironmentId, known: Known, link: Link) {
      const before = links.get(id);
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          // Said first of all: what somebody wants of it from here on is passed over by a computer that is not let in.
          link.say({ type: "welcome" });
          links.set(id, link);
        }),
        () =>
          Effect.gen(function* () {
            if (links.get(id) === link) {
              links.delete(id);
            }
            yield* endAll(link, "the computer is not there any more");
            yield* ask(store.seen(known.key));
            yield* tell;
          }),
      );
      yield* before?.end ?? Effect.void;
      // It may have been removed while it was let in.
      yield* dismiss;
      yield* ask(store.seen(known.key));
      yield* updates.offer(id, link);
      yield* tell;
    }),
    has: (id: EnvironmentId) => links.has(id),
    ids: Effect.sync(() => [...links.keys()]),
    check,
    say: (id: EnvironmentId, type: "pause" | "resume" | "stop" | "newKey") =>
      Effect.sync(() => {
        links.get(id)?.say({ type });
      }),
    giveBack: (id: EnvironmentId, path: string) =>
      Effect.sync(() => {
        links.get(id)?.say({ type: "giveBack", path });
      }),
    besides: (id: EnvironmentId) => Effect.sync(() => links.get(id)?.besides ?? []),
    home: (id: EnvironmentId) => Effect.sync(() => links.get(id)?.home),
    dismiss,
    tellRunning: (id: EnvironmentId, commands: RunningWord["commands"]) =>
      Effect.sync(() => {
        const link = links.get(id);
        if (link !== undefined && !Equal.equals(link.running, commands)) {
          link.running = commands;
          link.say({ type: "running", commands });
        }
      }),
    connect: Effect.fn("ComputerLinks.connect")(function* (
      environment: Pick<Environment, "id" | "name">,
      port: number,
    ) {
      const link = yield* present(environment);
      if (link.ports === undefined) {
        return yield* unavailable(environment, "Unreachable", "ports there can't be reached yet");
      }
      link.last += 1;
      return yield* link.ports.connect(link.last, environment, port);
    }),
    reach: Effect.fn("ComputerLinks.reach")(function* (environment: Pick<Environment, "id" | "name">, to: HostPort) {
      const link = yield* present(environment);
      if (link.ports === undefined || !link.reaches) {
        return yield* unavailable(environment, "Unreachable", OLDER_LINK);
      }
      link.last += 1;
      return yield* link.ports.reach(link.last, environment, to);
    }),
    /** Why nothing can go out through one that is there; nothing where it can. */
    whyNoWay: (id: EnvironmentId) => Effect.sync(() => (links.get(id)?.reaches === false ? OLDER_LINK : undefined)),
    traceless: (environment: Pick<Environment, "id" | "name">) =>
      Effect.map(present(environment), (link) => link.traceless),
    measure: (id: EnvironmentId) =>
      Effect.suspend((): Effect.Effect<Vitals | undefined> => links.get(id)?.vitals?.measure ?? Effect.undefined),
    /** Has a daemon of Pi started there, in a channel of its own. */
    open: Effect.fnUntraced(function* (
      environment: Pick<Environment, "id" | "name">,
      token: string,
      events: TransportEvents,
      { beside = false }: { readonly beside?: boolean } = {},
    ) {
      const link = yield* present(environment);
      const program = link.daemon?.hash ?? "";
      link.last += 1;
      const id = link.last;
      link.channels.set(id, events);
      link.unheard.add(id);
      link.say({ type: "open", id, token, program, ...(beside ? { beside } : {}) });
      const { owed } = link;
      link.owed = undefined;
      yield* owed ?? Effect.void;
      const transport: Transport = {
        write: (bytes) => {
          if (link.channels.has(id)) {
            link.send(id, bytes);
          }
        },
        close: () => {
          link.unheard.delete(id);
          if (link.channels.delete(id)) {
            link.say({ type: "close", id });
          }
        },
      };
      return transport;
    }),
  };
});
export type OpenComputers = Effect.Success<ReturnType<typeof makeOpenComputers>>;
