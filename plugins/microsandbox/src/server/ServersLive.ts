import { ask, asked } from "@loft/database/Store";
import { WELL } from "@loft/domain/ConnectionStatus";
import type { ConnectionFact, ConnectionState } from "@loft/domain/ConnectionStatus";
import { areInOrder } from "@loft/domain/Room";
import type { SaidRoom } from "@loft/domain/Room";
import { ProviderId } from "@loft/domain/Template";
import type { MostSize } from "@loft/domain/Template";
import { NotFound, Rejected } from "@loft/domain/error";
import { Self } from "@loft/plugin/Self";
import type { EnvironmentProvider } from "@loft/plugin/server/EnvironmentProvider";
import { Environments } from "@loft/plugin/server/Environments";
import { makeLiveness } from "@loft/plugin/server/Liveness";
import { Programs } from "@loft/plugin/server/Programs";
import type { ProgramCall } from "@loft/plugin/server/Programs";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import { Updatables, UpdateFailed } from "@loft/plugin/server/Updatables";
import { STATUSES } from "@loft/plugin/statuses";
import * as Iso from "@loft/utils/Iso";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Scope from "effect/Scope";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Signature from "effect/crypto/Signature";
import * as Base64 from "effect/encoding/Base64";
import * as Hex from "effect/encoding/Hex";
import type { RpcClientError } from "effect/rpc/RpcClientError";

import { MachineProblem, PROTOCOL } from "../ProgramRpcs.ts";
import type { NextKey, Program } from "../ProgramRpcs.ts";
import { PLUGIN } from "../Server.ts";
import type { Server, Together } from "../Server.ts";
import { TOPICS } from "../topics.ts";
import { ProgramStore } from "./ProgramStore.ts";
import type { Most, StoredProgram } from "./ProgramStore.ts";
import { allowanceOf, limitsIn } from "./allowance.ts";
import { makeProgramClient } from "./programClient.ts";
import type { ProgramClient } from "./programClient.ts";
import { providerAway, providerBy } from "./provider.ts";
import { Runtimes } from "./Runtimes.ts";
import { type LocalServers, routeServers } from "./routeServers.ts";
import { Servers } from "./Servers.ts";

/** As the program is called, in its address and in what it signs. */
export const PROGRAM = "loft-microsandbox";
/** Long enough to go to a server and run a command there. */
const INVITED = Duration.minutes(10);
/** So long a program may take to say who it is. */
const PATIENCE = Duration.seconds(15);

/** So long one that was removed has to go by itself. Then Loft hangs up: whoever has a copy of its key would stay. */
const FAREWELL = Duration.seconds(5);
/** How often a server looks whether another one was asked to remove what has called this one. */
const LOOKS = Duration.seconds(5);

interface Shown {
  readonly key: Uint8Array;
  readonly signed: Uint8Array;
  readonly protocol?: number;
  readonly next?: Uint8Array | undefined;
}

type Seen = Pick<StoredProgram, "name" | "seenAt">;
const whyAway = ({ name, seenAt }: Seen) =>
  `${name}, the server that runs these sandboxes, hasn't answered since ${Iso.minute(seenAt).replace("T", " ")} UTC. All sandboxes on it are away until it does, and no new one can be created there. As far as Loft knows, their disks stay as they are`;
const whyUnfit = ({ name }: Seen) =>
  `The program on ${name}, the server that runs these sandboxes, doesn't match this version of Loft. Run the command there again. Everything there keeps running`;

/** So long a program may take until it calls again: the newer one has a minute, and then the one before has another. */
const COMES_BACK = Duration.minutes(3);

/** How often it is noted that a server is there. */
const NOTED = Duration.minutes(1);

/** So long is waited for what a server says of itself, while somebody looks at it. */
const LOOK = Duration.seconds(2);

const UNKNOWN: { readonly facts: ReadonlyArray<ConnectionFact>; readonly trouble: string | null } = {
  facts: [],
  trouble: null,
};

const mostOf = ({ mostCpus, mostMemoryMb, mostDiskGb }: Most): MostSize => ({
  ...(mostCpus === null ? {} : { cpus: mostCpus }),
  ...(mostMemoryMb === null ? {} : { memoryMb: mostMemoryMb }),
  ...(mostDiskGb === null ? {} : { diskGb: mostDiskGb }),
});
/** As its program goes by it. */
const togetherOf = ({ togetherCpus, togetherMemoryMb, togetherDiskGb }: Most): Together => ({
  cpus: togetherCpus,
  memoryMb: togetherMemoryMb,
  diskGb: togetherDiskGb,
});
const roomIn = ({ keepsRoom, roomBelowGb, roomUntilGb }: Most): SaidRoom => ({
  isKept: keepsRoom,
  belowGb: roomBelowGb,
  untilGb: roomUntilGb,
});
const namedBy = ({ id, name, ...most }: Pick<StoredProgram, "id" | "name" | keyof Most>) => ({
  id: ProviderId.make(`${PLUGIN}:${id}`),
  name: `microsandbox on ${name}`,
  most: mostOf(most),
  ...(most.keepsRoom ? { keepsFree: roomIn(most) } : {}),
});
/** The ID in the table. */
const ownIdOf = (id: ProviderId) => id.slice(PLUGIN.length + 1);

const stateIn = ({ state, problem, comes }: Server, trouble: string | null, seen: Seen): ConnectionState => {
  switch (state) {
    case "Here":
      if (comes !== null) {
        return { _tag: "Busy", says: comes };
      }
      if (problem !== null) {
        return { _tag: "Broken", says: "Can't run sandboxes", why: problem, needsPerson: false };
      }
      return trouble === null ? WELL : { _tag: "Broken", says: "Needs attention", why: trouble, needsPerson: true };
    case "Away":
      return { _tag: "Broken", says: "Not responding", why: whyAway(seen), needsPerson: false };
    case "Unfit":
      return { _tag: "Broken", says: "Run the command again", why: whyUnfit(seen), needsPerson: true };
  }
};

export const makeServers = Effect.fn("makeServers")(function* () {
  const store = yield* ProgramStore;
  const random = yield* SecureRandom.SecureRandom;
  const signature = yield* Signature.Signature;
  const environments = yield* Environments;
  const programs = yield* Programs;
  const turnedOff = yield* TurnedOff;
  const updatables = yield* Updatables;
  const context = yield* Effect.context<Environments | Self>();
  const own = yield* Effect.scope;

  /** What stands for each server now. */
  const shown = new Map<ProviderId, Scope.Closeable>();
  /** Those that answer. Of two connections of one, as while Loft is updated, the newer. */
  const here = new Map<
    ProviderId,
    Pick<Program, "arch" | "system" | "hasRuntime" | "version" | "resizes" | "updates" | "notUpdated" | "usual"> & {
      readonly client: ProgramClient;
      readonly removed: Deferred.Deferred<void>;
      readonly newKey: Effect.Effect<void, MachineProblem | RpcClientError>;
    }
  >();
  const runtimes = yield* Runtimes;
  const { tell } = yield* Self;
  const liveness = makeLiveness<ProviderId>(tell(STATUSES));
  /** What each has said to be since this server started, also if it does not fit or is gone again. */
  const systems = new Map<ProviderId, string>();
  /** Those that have called with a program that does not fit. */
  const unfit = new Set<ProviderId>();
  let invited: { readonly word: string; readonly path: string; readonly until: number } | undefined;
  /** Who had the last word that was spent, and where its script was. */
  let came: { readonly path: string; readonly id: ProviderId } | undefined;

  // Each notification reads a full snapshot, so a slow runner only needs the latest.
  const changes = yield* PubSub.sliding<void>({ capacity: 1, replay: 1 });
  const changed = Effect.asVoid(PubSub.publish(changes, undefined));
  yield* changed;

  const show = Effect.fnUntraced(function* (provider: EnvironmentProvider) {
    const before = shown.get(provider.id);
    const scope = yield* Scope.fork(own);
    // Its own scope first: that of the whole plugin is among what is around, and it would stay until that ends.
    yield* Environments.put(provider).pipe(Scope.provide(scope), Effect.provideContext(context));
    shown.set(provider.id, scope);
    yield* changed;
    yield* before === undefined ? Effect.void : Scope.close(before, Exit.void);
  });

  const known = ask(store.all);

  const started = yield* Clock.currentTimeMillis;
  for (const row of yield* known) {
    // One missed note during the restart need not mean the server was already down.
    const connecting = row.problem === null && started - row.seenAt <= 2 * Duration.toMillis(NOTED);
    yield* show({ ...providerAway(namedBy(row), whyAway(row)), connecting });
  }

  /** What a program signs that was answered so. `next` is the key that it tells of by that. */
  const isSigned = (
    { origin, pin }: Pick<ProgramCall, "origin" | "pin">,
    challenge: string,
    { key, signed, protocol = PROTOCOL, next }: Shown,
  ) =>
    Signature.publicKey(Signature.ed25519, key).pipe(
      Effect.flatMap((theirs) =>
        signature.verify(
          theirs,
          signed,
          // With the key that answered it: somebody in between has another one, and can do nothing with this.
          new TextEncoder().encode(
            [
              `${PROGRAM} ${protocol}`,
              origin,
              ...(pin === null ? [] : [pin]),
              origin,
              challenge,
              ...(next === undefined ? [] : [Base64.encode(next)]),
            ].join("\n"),
          ),
        ),
      ),
      // A key that is none.
      Effect.orElseSucceed(() => false),
    );

  /** Has a program be known by its next key, and by this one no more. Says whether it is, also if that was done before. */
  const renew = Effect.fnUntraced(function* (
    at: Pick<ProgramCall, "origin" | "pin">,
    challenge: string,
    former: Uint8Array,
    next: NextKey,
  ) {
    const isTold =
      (yield* isSigned(at, challenge, { key: next.key, signed: next.signature, next: next.key })) &&
      (yield* isSigned(at, challenge, { key: former, signed: next.former, next: next.key }));
    if (!isTold) {
      return false;
    }
    return yield* ask(store.renew(Base64.encode(former), Base64.encode(next.key)));
  });

  /** The invitation whose word it has, which nobody else can use from then on. */
  const spend = Effect.fnUntraced(function* (word: string | null) {
    const by = invited;
    if (by === undefined || by.word !== word || by.until <= (yield* Clock.currentTimeMillis)) {
      return undefined;
    }
    invited = undefined;
    return by;
  });

  /** The row of who has called; nothing if nobody lets it in. */
  const letIn = Effect.fnUntraced(function* ({ key: bytes, name, version, problem, invitation }: Program) {
    const key = Base64.encode(bytes);
    const values = { name: name.slice(0, 200), version: version.slice(0, 100), problem };
    const seen = yield* ask(store.called(key, values));
    const by = yield* spend(invitation);
    if (by === undefined) {
      return seen;
    }
    const row = seen ?? (yield* ask(store.add(key, values)));
    came = { path: by.path, id: namedBy(row).id };
    return row;
  });

  /** Has nothing of it here any more. */
  const forget = Effect.fnUntraced(function* (id: ProviderId) {
    here.delete(id);
    systems.delete(id);
    unfit.delete(id);
    yield* liveness.forget(id);
    const scope = shown.get(id);
    shown.delete(id);
    yield* changed;
    yield* scope === undefined ? Effect.void : Scope.close(scope, Exit.void);
  });

  const noteLeft = (id: string) => Effect.catchTag(store.left(id), "SqlError", (error) => Effect.logDebug(error));

  /** Waits until its row is gone, whichever server was asked for that. */
  const isRemoved = (id: string) =>
    store.has(id).pipe(
      Effect.map((isThere) => !isThere),
      // Without the database nobody knows, and what runs there goes on.
      Effect.catchTag("SqlError", () => Effect.succeed(false)),
      Effect.delay(LOOKS),
      Effect.repeat({ until: (isGone) => isGone }),
    );

  /** How much memory it has now, or had when it last said so. */
  const measured = Effect.fnUntraced(function* ({ id, memoryMb: before }: StoredProgram, client: ProgramClient) {
    const vitals = yield* client.vitals().pipe(
      Effect.timeout(LOOK),
      Effect.catchTag(["RpcClientError", "TimeoutError"], (error) =>
        Effect.as(Effect.logWarning("A server did not say how much memory it has", { server: id, error }), undefined),
      ),
    );
    if (vitals === undefined) {
      return before;
    }
    const memoryMb = Math.floor(vitals.memory.size / 1024 ** 2);
    if (memoryMb !== before) {
      yield* ask(store.measured(id, memoryMb));
    }
    return memoryMb;
  });

  const hear: Servers["Service"]["hear"] = Effect.fn("Servers.hear")(
    function* ({ origin, pin, socket, ending }) {
      const { client, closed } = yield* makeProgramClient(socket);
      const challenge = Hex.encode(yield* random.randomBytes(32));
      const hello = yield* Effect.timeout(client.hello({ server: origin, challenge }), PATIENCE);
      const refuse = (why: string) => Effect.andThen(client.refuse({ why }), closed);
      const isKnown = yield* isSigned({ origin, pin }, challenge, {
        ...hello,
        signed: hello.signature,
        next: undefined,
      });
      if (hello.protocol !== PROTOCOL) {
        const unfitting = isKnown ? yield* letIn({ ...hello, invitation: null }) : undefined;
        if (unfitting !== undefined) {
          const named = namedBy(unfitting);
          systems.set(named.id, hello.system);
          unfit.add(named.id);
          yield* show(providerAway(named, whyUnfit(unfitting)));
          yield* liveness.down(named.id, "Its program does not fit this Loft");
          yield* tell(TOPICS.servers);
        }
        return yield* refuse(
          "This Loft needs another version of Loft Microsandbox. Under Environments it shows the command to run here again",
        );
      }
      let key = hello.key;
      // Told before, and it does not know what became of that: Loft may have it already, and the one before no more.
      const pending = hello.next ?? undefined;
      const isRenewed = isKnown && pending !== undefined && (yield* renew({ origin, pin }, challenge, key, pending));
      if (isRenewed) {
        key = pending.key;
      }
      const row = isKnown ? yield* letIn({ ...hello, key }) : undefined;
      if (row === undefined) {
        return yield* refuse(
          "This Loft does not know this server, or the command has run out. Ask Loft for a new one, under Environments",
        );
      }
      const { usual = null } = hello;
      const removed = yield* Deferred.make<void>();
      yield* client.welcome();
      // Before Loft asks it for a sandbox. Of a server, Loft has to know how much it can give.
      const memoryMb = usual === null ? yield* measured(row, client) : row.memoryMb;
      if (usual !== null) {
        yield* client.limits(togetherOf(row));
      }
      const named = { ...namedBy(row), together: limitsIn(allowanceOf({ ...row, memoryMb }, usual)) };
      systems.set(named.id, hello.system);
      const newKey = Effect.gen(function* () {
        const nextChallenge = Hex.encode(yield* random.randomBytes(32));
        const next = yield* client.nextKey({ server: origin, challenge: nextChallenge });
        if (!(yield* renew({ origin, pin }, nextChallenge, key, next))) {
          return yield* new MachineProblem({ reason: "Refused", detail: "Its keys do not fit" });
        }
        ({ key } = next);
        return yield* client.keyTaken({ key });
      });
      yield* Effect.acquireRelease(
        Effect.all([
          Effect.sync(() => {
            here.set(named.id, { ...hello, client, removed, newKey });
            unfit.delete(named.id);
          }),
          // Its program may be a newer one by now.
          updatables.changed,
          show(providerBy(named, { client, resizes: hello.resizes }, tell(STATUSES))),
          liveness.up(named.id),
          tell(TOPICS.servers),
        ]),
        () =>
          Effect.gen(function* () {
            // Another connection may have its place by now, or it was removed.
            if (here.get(named.id)?.client !== client) {
              return;
            }
            here.delete(named.id);
            yield* noteLeft(row.id);
            // Its limits may be others by now.
            const now = (yield* known).find(({ id }) => id === row.id) ?? row;
            yield* show(providerAway(namedBy(now), whyAway(now)));
            yield* liveness.down(named.id, "The connection ended");
            yield* tell(TOPICS.servers);
          }),
      );
      // Beside all else: its machines do not wait for that.
      yield* (isRenewed ? client.keyTaken({ key }) : hello.wantsNewKey ? newKey : Effect.void).pipe(
        Effect.ignore({ log: true }),
        Effect.forkScoped,
      );
      // For the next version of its program.
      yield* programs
        .ready(PROGRAM, { system: hello.system, arch: hello.arch })
        .pipe(Effect.ignore({ log: "Warn", message: "A server's program did not come" }), Effect.forkScoped);
      // A Loft that is killed could not say otherwise since when it is away.
      yield* noteLeft(row.id).pipe(Effect.delay(NOTED), Effect.forever, Effect.forkScoped);
      yield* ending.pipe(Effect.andThen(client.another()), Effect.ignore, Effect.forkScoped);
      const sentAway = Effect.gen(function* () {
        yield* Effect.raceFirst(Deferred.await(removed), isRemoved(row.id));
        if (here.get(named.id)?.client === client) {
          yield* forget(named.id);
        }
        yield* client.leave().pipe(Effect.timeout(FAREWELL), Effect.ignore({ log: true }));
      });
      return yield* Effect.raceFirst(closed, sentAway);
    },
    (effect) =>
      Effect.catchTags(effect, {
        // It hung up, or never said who it is.
        RpcClientError: () => Effect.void,
        TimeoutError: () => Effect.void,
      }),
  );

  const stateOf = (id: ProviderId): Server["state"] => (here.has(id) ? "Here" : unfit.has(id) ? "Unfit" : "Away");
  /** What is in the way there: `problem` is what the program said itself. */
  const standingOf = (id: ProviderId, problem: string | null): Pick<Server, "problem" | "comes"> => {
    const now = here.get(id);
    if (now === undefined || problem !== null || now.hasRuntime) {
      return { problem: now === undefined ? null : problem, comes: null };
    }
    const trouble = runtimes.troubleOf(`${now.system}-${now.arch}`);
    return trouble === undefined
      ? { problem: null, comes: `Gets microsandbox ${runtimes.version}` }
      : {
          problem: `This Loft cannot get microsandbox ${runtimes.version} for it, and no machine can run without that. ${trouble} It is tried again each minute`,
          comes: null,
        };
  };
  /** What its program says of it now. */
  const having = Effect.fnUntraced(function* (id: ProviderId) {
    const client = here.get(id)?.client;
    if (client === undefined || (yield* turnedOff.has(id))) {
      return UNKNOWN;
    }
    const { machines, trouble = null } = yield* client.list();
    const awake = machines.filter(({ state }) => state === "awake").length;
    const facts: ReadonlyArray<ConnectionFact> = [
      {
        name: "Environments awake",
        value: { _tag: "Text", text: `${awake} of ${machines.length}`, since: null },
      },
    ];
    return { facts, trouble };
  });
  const togetherIn = (id: ProviderId, row: Parameters<typeof allowanceOf>[0]) => {
    const now = here.get(id);
    return now === undefined ? null : allowanceOf(row, now.usual ?? null);
  };
  const serverOf = ({ version, problem, ...row }: StoredProgram): Server => {
    const { id } = namedBy(row);
    return {
      providerId: id,
      name: row.name,
      state: stateOf(id),
      version,
      most: mostOf(row),
      system: systems.get(id) ?? null,
      together: togetherIn(id, row),
      room: roomIn(row),
      ...standingOf(id, problem),
    };
  };

  const local: LocalServers = {
    list: Effect.map(asked(store.all), (all) => all.map(serverOf)),
    statuses: Effect.flatMap(
      known,
      Effect.forEach(
        Effect.fnUntraced(function* (row) {
          const server = serverOf(row);
          const { providerId, version } = server;
          const now = yield* having(providerId).pipe(
            Effect.timeout(LOOK),
            Effect.catchTag("MachineProblem", ({ detail }) => Effect.succeed({ ...UNKNOWN, trouble: detail })),
            Effect.orElseSucceed(() => UNKNOWN),
          );
          const facts: ReadonlyArray<ConnectionFact> = [
            ...liveness.factsOf(providerId, { up: ["Server", "Answers"], heard: "Last answer" }),
            ...now.facts,
            { name: "Loft Microsandbox", value: { _tag: "Text", text: version, since: null } },
          ];
          return { key: providerId, status: { state: stateIn(server, now.trouble, row), facts } };
        }),
        { concurrency: "unbounded" },
      ),
    ),
    invite: Effect.gen(function* () {
      const word = Hex.encode(yield* random.randomBytes(16));
      const script = yield* programs.script(PROGRAM, word);
      const forWindows = yield* programs.script(PROGRAM, word, "powershell");
      if (script === null || forWindows === null) {
        const detail = "This Loft was built without Loft Microsandbox, so there is none to get from it";
        return yield* new Rejected({ reason: { _tag: "Invalid" }, detail });
      }
      const until = (yield* Clock.currentTimeMillis) + Duration.toMillis(INVITED);
      invited = { word, path: script.path, until };
      return { ...script, windowsPath: forWindows.path, until };
    }),
    uninvite: Effect.sync(() => {
      invited = undefined;
    }),
    calledBy: ({ path }) => Effect.sync(() => (came?.path === path ? came.id : undefined)),
    newKey: Effect.fn("Servers.newKey")(function* (id) {
      const called = here.get(id);
      if (called === undefined) {
        return yield* new Rejected({ reason: { _tag: "Unavailable" }, detail: "Its program isn't responding" });
      }
      return yield* called.newKey.pipe(
        Effect.timeout(PATIENCE),
        // BOUNDARY: older RPC peers send a defect for an unknown method. No failed key exchange may expose its payload.
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.interrupt
            : Effect.fail(
                new Rejected({
                  reason: { _tag: "Unavailable" },
                  detail: "It did not make another key. If its program is an older one, run the command there again",
                }),
              ),
        ),
      );
    }),
    updating: Effect.fnUntraced(function* (id) {
      const before = here.get(id);
      const signed =
        before?.updates === true
          ? yield* programs.signed(PROGRAM, { system: before.system, arch: before.arch })
          : undefined;
      if (before === undefined || signed === undefined) {
        return undefined;
      }
      const { file, sha256, signature: by } = signed;
      const ready = programs.ready(PROGRAM, { system: before.system, arch: before.arch });
      return Effect.fn("Servers.update")(function* (say) {
        yield* say("Downloading");
        yield* Effect.catchTag(ready, "SetupFailed", ({ detail }) => Effect.fail(new UpdateFailed({ detail })));
        yield* before.client.update({ file, sha256, signature: by }).pipe(
          Effect.catchTags({
            MachineProblem: ({ detail }) => Effect.fail(new UpdateFailed({ detail })),
            RpcClientError: () => Effect.void,
          }),
          // It ends by that, and does not answer: what waits for that here is given up with the connection.
          Effect.catchCauseIf(Cause.hasInterruptsOnly, () => Effect.void),
        );
        yield* say("Starting the new version");
        const now = yield* Effect.sync(() => here.get(id)).pipe(
          Effect.delay("1 second"),
          Effect.repeat({ until: (one) => one !== undefined && one.client !== before.client }),
          Effect.timeoutOrElse({
            duration: COMES_BACK,
            orElse: () => Effect.fail(new UpdateFailed({ detail: "Its program hasn't connected again since" })),
          }),
        );
        if (now?.version === before.version) {
          const detail = now.notUpdated ?? "The connection ended before the new version was there";
          return yield* new UpdateFailed({ detail });
        }
        return undefined;
      });
    }),
    limit: Effect.fn("Servers.limit")(function* (
      id,
      { most: { cpus = null, memoryMb = null, diskGb = null }, together, room },
    ) {
      if (!areInOrder(room)) {
        const detail = "More has to be free when Loft stops archiving than when it starts";
        return yield* new Rejected({ reason: { _tag: "Invalid" }, detail });
      }
      const before = (yield* known).find((one) => namedBy(one).id === id);
      const { awake, ...said } = together ?? {
        awake: before?.togetherAwake ?? null,
        cpus: before?.togetherCpus ?? null,
        memoryMb: before?.togetherMemoryMb ?? null,
        diskGb: before?.togetherDiskGb ?? null,
      };
      const row = yield* ask(
        store.limit(ownIdOf(id), {
          mostCpus: cpus,
          mostMemoryMb: memoryMb,
          mostDiskGb: diskGb,
          togetherAwake: awake,
          togetherCpus: said.cpus,
          togetherMemoryMb: said.memoryMb,
          togetherDiskGb: said.diskGb,
          keepsRoom: room.isKept,
          roomBelowGb: room.belowGb,
          roomUntilGb: room.untilGb,
        }),
      );
      if (row === undefined) {
        return yield* new NotFound({ entity: "EnvironmentProvider", id });
      }
      const called = here.get(id);
      const { usual = null } = called ?? {};
      if (called !== undefined && usual !== null && together !== null) {
        // It hears them again as it calls the next time.
        yield* Effect.ignore(called.client.limits(said));
      }
      return yield* show(
        called === undefined
          ? providerAway(namedBy(row), unfit.has(id) ? whyUnfit(row) : whyAway(row))
          : providerBy({ ...namedBy(row), together: limitsIn(allowanceOf(row, usual)) }, called, tell(STATUSES)),
      );
    }),
    remove: Effect.fn("Servers.remove")(function* (id) {
      const isKnown = (yield* known).some((row) => namedBy(row).id === id);
      if (!isKnown) {
        return yield* new NotFound({ entity: "EnvironmentProvider", id });
      }
      const left = yield* environments.madeBy(id);
      if (left.length > 0) {
        const detail = `Delete its environments first: ${left.map(({ name }) => name).join(", ")}`;
        return yield* new Rejected({ reason: { _tag: "InUse" }, detail });
      }
      // Whatever its program says to it. One that is away finds out as it calls again.
      yield* ask(store.remove(ownIdOf(id)));
      yield* turnedOff.forget(id);
      const called = here.get(id);
      yield* forget(id);
      return yield* called === undefined ? Effect.void : Effect.asVoid(Deferred.succeed(called.removed, undefined));
    }),
    hear,
  };

  return yield* routeServers(
    local,
    here,
    changes,
    (server, client, resizes) => {
      const named = {
        id: server.providerId,
        name: `microsandbox on ${server.name}`,
        most: server.most,
        ...(server.room.isKept ? { keepsFree: server.room } : {}),
        ...(server.together === null ? {} : { together: limitsIn(server.together) }),
      };
      return show(
        server.state === "Here"
          ? providerBy(named, { client, resizes }, tell(STATUSES))
          : providerAway(named, server.problem ?? "The sandbox server isn't responding"),
      );
    },
    forget,
  );
});

export const ServersLive = Layer.effect(Servers, makeServers());

/** What the program calls. */
export const heard = Programs.addMade(
  Effect.gen(function* () {
    const { hear } = yield* Servers;
    const { file } = yield* Runtimes;
    return { name: PROGRAM, hear, file };
  }),
);
