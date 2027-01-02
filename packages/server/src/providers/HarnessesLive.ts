import { asked, makeAtomically, orDieAway } from "@loft/database/Store";
import { passingOver, throughOutages } from "@loft/database/statements";
import type { EngineId } from "@loft/domain/Engine";
import type { Environment } from "@loft/domain/Environment";
import type { Harness, HarnessKindId, HarnessRepository, HarnessState, SaveHarness } from "@loft/domain/Harness";
import { partsOf } from "@loft/domain/Model";
import type { ModelId } from "@loft/domain/Model";
import { NotFound, Rejected } from "@loft/domain/error";
import { PROVIDERS } from "@loft/domain/TurnedOff";
import { HARNESSES } from "@loft/domain/Updatable";
import { ALL_ZONES } from "@loft/domain/Zones";
import { NO_TURN_LIMITS } from "@loft/domain/TurnSlot";
import type { HarnessProgram } from "@loft/plugin/server/Harnesses";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Struct from "effect/Struct";

import { Catalog } from "../catalog/Catalog.ts";
import { Changes } from "../changes/Changes.ts";
import { TurnedOff } from "../equipment/TurnedOff.ts";
import { Harnesses } from "./Harnesses.ts";
import type { SignedInModel } from "./Harnesses.ts";
import { HarnessStore } from "./HarnessStore.ts";
import type { StoredHarness } from "./HarnessStore.ts";
import { HarnessStoreLive } from "./HarnessStoreLive.ts";
import { Providers } from "./Providers.ts";
import { ProviderStore } from "./ProviderStore.ts";
import { ProviderStoreLive } from "./ProviderStoreLive.ts";
import { chosenOver, makeHarnessUpdates, pinnedVersion, programOf } from "./harnessUpdates.ts";
import { isNamedBy } from "./releaseFiles.ts";
import { RepositoryPrograms } from "./RepositoryPrograms.ts";

/** Why nobody can sign in to a program there for agents to use. */
const whyNoHost = ({ name, target, isTurnedOff }: Environment): string | undefined => {
  if (isTurnedOff === true) {
    return `Nothing may run on ${name}`;
  }
  switch (target._tag) {
    case "Ssh":
    case "Local":
      return undefined;
    case "Made":
      return `${name} is a sandbox and could fall asleep while the harness works`;
    case "Computer":
      return `${name} only lets programs reach what its own rules allow`;
  }
};

/** How often a program that is on its way is asked about. */
const OFTEN = "2 seconds";

/** Between two looks for newer versions. The makers count who asks. The first is once Loft has begun its work. */
const LOOKS = "1 hour";
const FIRST_LOOK = "1 minute";

const away = (detail: string): HarnessState => ({ _tag: "Away", detail });

export const makeHarnesses = Effect.fn("makeHarnesses")(function* () {
  const store = yield* HarnessStore;
  const providerStore = yield* ProviderStore;
  const providers = yield* Providers;
  const catalog = yield* Catalog;
  const { tell } = yield* Changes;
  const turnedOff = yield* TurnedOff;
  const repositories = yield* RepositoryPrograms;
  const atomically = yield* makeAtomically();
  const running = new Map<HarnessKindId, { readonly program: HarnessProgram; readonly engine: EngineId }>();

  const described = ({ chosen: _chosen, ...one }: StoredHarness): Harness => ({
    ...one,
    hasPlugin: running.has(one.kind),
  });
  const find = Effect.fnUntraced(function* (name: string) {
    const one = (yield* asked(store.list)).find((harness) => harness.name === name);
    return one ?? (yield* new NotFound({ entity: "Provider", id: name }));
  });

  const look = Effect.fn("Harnesses.look")(function* (name: string) {
    const one = yield* find(name);
    const kind = running.get(one.kind)?.program;
    if (kind === undefined || newerOnes.isTrying(name)) {
      return described(one);
    }
    const { updates } = yield* catalog.settings;
    const environment =
      one.environmentId === null
        ? undefined
        : yield* catalog.environment(one.environmentId).pipe(Effect.catchTag("NotFound", () => Effect.undefined));
    const { state, models = one.models } =
      environment === undefined
        ? { state: away("Its server no longer exists") }
        : yield* kind
            .look({
              environment,
              folder: one.folder,
              ...programOf(repositories, kind, one, updates),
            })
            .pipe(Effect.catchTag("EnvironmentUnavailable", ({ message }) => Effect.succeed({ state: away(message) })));
    const pinned = pinnedVersion(one, updates);
    if (!("version" in state) && pinned !== undefined && one.chosen !== pinned) {
      yield* asked(store.choose(one, pinned));
    }
    yield* asked(store.say(one, { state, models }));
    return described(yield* find(name));
  }, orDieAway);
  const followed = yield* FiberMap.make<string>();
  /** Asks again for as long as its program is on its way, so that whoever looks sees how far that is. */
  const follow = (name: string) =>
    FiberMap.run(
      followed,
      name,
      Effect.sleep(OFTEN).pipe(
        Effect.andThen(look(name)),
        Effect.repeat({ while: ({ state }) => state?._tag === "Getting" }),
        Effect.ignore({ log: "Warn", message: "Nobody could ask how far a program is" }),
      ),
      { onlyIfMissing: true },
    );
  const lookNow = Effect.fnUntraced(function* (name: string) {
    return yield* Effect.tap(look(name), ({ state }) => (state?._tag === "Getting" ? follow(name) : Effect.void));
  });

  const isOn = ({ name }: StoredHarness) =>
    Effect.map(turnedOff.has({ page: PROVIDERS, row: name }), (isOff) => !isOff);
  /** Has those that Loft looks after and that are on get the version that it brings now, if they had another one. */
  const lookAtOld = Effect.fnUntraced(
    function* (kind: HarnessProgram) {
      const { updates } = yield* catalog.settings;
      const old = (yield* asked(store.list)).filter((one) => {
        const { program, state } = one;
        const version = chosenOver(kind, one, updates) ?? kind.version;
        return (
          one.kind === kind.id &&
          program === null &&
          // Those of a repository are of the version that somebody took from there.
          one.repository === null &&
          !(state !== null && "version" in state && state.version === version)
        );
      });
      yield* Effect.forEach(yield* Effect.filter(old, isOn), ({ name }) => lookNow(name), {
        concurrency: "unbounded",
        discard: true,
      });
    },
    Effect.ignore({ log: "Warn", message: "Programs on hosts were not looked after" }),
  );

  /** The newest release of a repository, which has the file that somebody chose. */
  const newestOf = Effect.fnUntraced(function* (repository: HarnessRepository) {
    const { tag, names } = yield* repositories.newest(repository);
    return names.some(isNamedBy(repository.file, tag))
      ? tag
      : yield* new Rejected({
          reason: { _tag: "Invalid" },
          detail: `The release ${tag} has no file ${repository.file}`,
        });
  });

  const known = Effect.map(asked(store.list), (all) =>
    all.flatMap((one) => {
      const kind = running.get(one.kind);
      return kind === undefined ? [] : [{ one, ...kind }];
    }),
  );

  const newerOnes = makeHarnessUpdates({
    store,
    repositories,
    known: orDieAway(
      Effect.flatMap(
        known,
        Effect.filter(({ one }) => isOn(one)),
      ),
    ),
    environments: catalog.environments,
    changed: Effect.andThen(tell("providers"), tell("models")),
  });
  // Who does not want to hear of it, nobody asks the makers for.
  const checkUnlessOff = Effect.gen(function* () {
    const { updates } = yield* catalog.settings;
    yield* updates?.kinds?.[HARNESSES] === "off" ? Effect.void : newerOnes.check;
  });
  yield* throughOutages(checkUnlessOff).pipe(
    passingOver("Newer versions of harnesses were not looked for"),
    Effect.delay(FIRST_LOOK),
    Effect.andThen(Effect.sleep(LOOKS)),
    Effect.forever,
    Effect.forkScoped,
  );

  const updatesInHarnesses = newerOnes.all;
  const check = newerOnes.check;
  const list = orDieAway(Effect.map(asked(store.list), (all) => all.map(described)));

  const shell = Effect.fn("Harnesses.shell")(function* (name: string) {
    const one = yield* find(name);
    const kind = running.get(one.kind)?.program;
    if (one.environmentId === null || kind === undefined) {
      return yield* new NotFound({ entity: "Provider", id: name });
    }
    return {
      environmentId: one.environmentId,
      ...kind.shell({ folder: one.folder, ...programOf(repositories, kind, one, (yield* catalog.settings).updates) }),
    };
  }, orDieAway);

  const kinds = Effect.sync(() =>
    [...running.values()].map(({ program }) => Struct.pick(program, ["id", "name", "version", "home", "mark"])),
  );

  const save = Effect.fn("Harnesses.save")(function* ({
    name,
    kind,
    environmentId,
    folder: said,
    program,
    repository,
  }: SaveHarness) {
    if (!running.has(kind)) {
      return yield* new Rejected({
        reason: { _tag: "Invalid" },
        detail: "The plugin for this harness is turned off",
      });
    }
    const problem = whyNoHost(yield* catalog.environment(environmentId));
    if (problem !== undefined) {
      return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: problem });
    }
    const isOther = (one: { readonly name: string }) => one.name === name;
    const taken = new Rejected({ reason: { _tag: "NameTaken" }, detail: `A provider called ${name} already exists` });
    // One of a variable is in no table.
    if ((yield* providers.list).some(isOther)) {
      return yield* taken;
    }
    const folder = said ?? `~/.local/share/loft/harness/${name}`;
    const before = (yield* asked(store.list)).find((one) => one.name === name);
    const isSame =
      before !== undefined &&
      before.environmentId === environmentId &&
      before.folder === folder &&
      before.repository?.address === repository?.address &&
      before.repository?.file === repository?.file;
    // The person says no version: it is the newest that there is now.
    const chosen = repository === null || isSame ? null : yield* newestOf(repository);
    yield* atomically(
      Effect.gen(function* () {
        if ((yield* providerStore.locked).some(isOther)) {
          return yield* taken;
        }
        yield* store.save({
          name,
          kind,
          environmentId,
          folder,
          program: repository === null ? program : null,
          repository,
          chosen,
        });
        return undefined;
      }),
    );
    return yield* lookNow(name);
  }, orDieAway);

  const remove = Effect.fn("Harnesses.remove")((name: string) => orDieAway(asked(store.remove(name))));

  const marks = Effect.gen(function* () {
    const [own, zones, limits] = yield* Effect.all(
      [asked(providerStore.marks), asked(providerStore.zones), asked(providerStore.turnLimits)],
      { concurrency: 3 },
    );
    return (yield* asked(store.list)).map(({ name, kind }) => {
      return {
        name,
        usual: running.get(kind)?.program.mark ?? null,
        own: own.get(name) ?? null,
        zones: zones.get(name) ?? ALL_ZONES,
        turnLimits: limits.get(name) ?? NO_TURN_LIMITS,
      };
    });
  }).pipe(orDieAway);

  const offered = Effect.gen(function* () {
    return yield* Effect.forEach(
      yield* known,
      Effect.fnUntraced(function* ({ one, engine }) {
        const models = yield* Effect.forEach(
          one.models,
          Effect.fnUntraced(function* ({ id, name, made, efforts, fast }) {
            const found = yield* providers.knownOf(made ?? id);
            const model: SignedInModel = {
              id,
              // Only the program can say which model it is: one that is called alike may be another.
              ...(made === undefined || found.made === null
                ? { name }
                : { name: found.name ?? name, made: found.made }),
              ...found.facts,
              efforts,
              ...(fast ? { speeds: ["normal", "fast"] } : {}),
              // It is paid for by the person's plan.
              price: null,
            };
            return model;
          }),
        );
        return { provider: one.name, engine, models };
      }),
    );
  }).pipe(orDieAway);

  const behind = Effect.fn("Harnesses.behind")(function* (model: ModelId) {
    const { provider } = partsOf(model);
    return (yield* asked(store.has(provider))) ? provider : null;
  }, orDieAway);

  const there = Effect.gen(function* () {
    const environments = yield* catalog.environments;
    const { updates } = yield* catalog.settings;
    return (yield* known).map(({ one, program }) =>
      Object.assign(programOf(repositories, program, one, updates), {
        ...Struct.pick(one, ["name", "kind", "folder", "models"]),
        environment: environments.find(({ id }) => id === one.environmentId) ?? null,
      }),
    );
  }).pipe(orDieAway);

  const know = Effect.fn("Harnesses.know")(function* (program: HarnessProgram, engine: EngineId) {
    const changed = Effect.andThen(tell("providers"), tell("models"));
    yield* Effect.acquireRelease(
      Effect.suspend(() => {
        if (running.has(program.id)) {
          return Effect.die(new Error(`There is a program ${program.id} already`));
        }
        running.set(program.id, { program, engine });
        return changed;
      }),
      () =>
        Effect.suspend(() => {
          running.delete(program.id);
          return changed;
        }),
    ).pipe(
      // After an update of Loft, so that no agent has to wait for the program that came with it. One that was off
      // meanwhile gets it once it is on.
      Effect.andThen(Effect.forkScoped(Stream.runForEach(turnedOff.changes, () => lookAtOld(program)))),
      Effect.asVoid,
    );
  });

  return Harnesses.of({
    updates: updatesInHarnesses,
    check,
    list,
    shell,
    kinds,
    save,
    look: lookNow,
    remove,
    marks,
    offered,
    behind,
    there,
    know,
  });
});

export const HarnessesLive = Layer.effect(Harnesses, makeHarnesses()).pipe(
  Layer.provide(Layer.merge(HarnessStoreLive, ProviderStoreLive)),
);
