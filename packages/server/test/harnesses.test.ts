import { EngineId } from "@loft/domain/Engine";
import { EnvironmentUnavailable } from "@loft/domain/Environment";
import { HarnessKindId } from "@loft/domain/Harness";
import type { HarnessState } from "@loft/domain/Harness";
import { modelIdOf } from "@loft/domain/Model";
import { ProviderName } from "@loft/domain/Provider";
import { passing, waitUntil } from "@loft/domain/testing/waiting";
import type { HarnessPlace, HarnessProgram } from "@loft/plugin/server/Harnesses";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import type { Harnesses } from "../src/providers/Harnesses.ts";
import { catalogOf, input, makeProvidersHere } from "./support/kits/providersHere.ts";

const OARS = HarnessKindId.make("oars");
const ENGINE = EngineId.make("oars");
const NAME = ProviderName.make("rowing");
const OTHER = ProviderName.make("sculling");
const READY = { _tag: "Ready", version: "2.1.0", plan: "Oars Max", until: null } as const;
const OLD = { ...READY, version: "2.0.0" } as const;

type Said = Exclude<HarnessState, { _tag: "Away" }>;

/** A program that says of itself what is in `says` for its folder, and cannot be asked where nothing is. */
const begun = Effect.fnUntraced(function* (variables: Readonly<Record<string, string>> = {}) {
  const here = makeProvidersHere();
  const says = new Map<string, Said>();
  const program: HarnessProgram = {
    id: OARS,
    name: "Oars",
    version: "2.1.0",
    home: "https://oars.invalid/install",
    mark: "Claude",
    shell: ({ folder, program: own }) => ({ program: own ?? `${folder}/oars`, env: { HOME: folder } }),
    look: Effect.fnUntraced(function* ({ environment: { name }, folder }: HarnessPlace) {
      const state = says.get(folder);
      return state === undefined
        ? yield* new EnvironmentUnavailable({
            environment: name,
            reason: { _tag: "Unreachable" },
            detail: "nobody answers",
          })
        : {
            state,
            models: [
              { id: "opus", name: "Opus", made: "anthropic/claude-opus-5-6", efforts: ["low", "high"] },
              { id: "claude-opus-5-6", name: "Only alike", efforts: null },
            ],
          };
    }),
  };
  const services = yield* here.start(variables);
  const environmentId = yield* here.environment();
  const add = (name: ProviderName, state: Said = READY, own: string | null = null) => {
    says.set(`~/${name}`, state);
    return services.harnesses.save({
      name,
      kind: OARS,
      environmentId,
      folder: `~/${name}`,
      program: own,
      repository: null,
    });
  };
  return { here, says, program, environmentId, add, ...services };
});

const stateOf = ({ list }: Harnesses["Service"], name: string) =>
  Effect.map(list, (all) => all.find((one) => one.name === name)?.state);

it.effect("offers the models of a program on its engine, with what is known of them and without a price", () =>
  Effect.gen(function* () {
    const { add, harnesses, program, providers } = yield* begun();
    const price = { input: 1, output: 2, cacheRead: 0, cacheWrite: 0, tiers: [] };
    const facts = { made: "anthropic/claude-opus-5-6", name: "Claude Opus", window: 1_000_000, price };
    yield* providers.know(
      catalogOf({ "anthropic/claude-opus-5-6": facts, "claude-opus-5-6": { ...facts, name: "Not this one" } }),
    );
    yield* harnesses.know(program, ENGINE);
    const saved = yield* add(NAME);
    const [offered] = yield* harnesses.offered;
    expect(saved).toMatchObject({ state: READY, hasPlugin: true });
    expect(offered).toMatchObject({
      provider: NAME,
      engine: ENGINE,
      models: [
        {
          id: "opus",
          name: "Claude Opus",
          made: "anthropic/claude-opus-5-6",
          efforts: ["low", "high"],
          window: 1_000_000,
          price: null,
        },
        // Only the program can say which model it is.
        { id: "claude-opus-5-6", name: "Only alike", price: null },
      ],
    });
    expect(offered?.models[1]).not.toHaveProperty("made");
    expect(yield* harnesses.behind(modelIdOf(NAME, "opus"))).toBe(NAME);
    expect(yield* harnesses.behind(modelIdOf(OTHER, "opus"))).toBeNull();
  }),
);

it.effect("offers nothing of a program whose plugin is off, and keeps it", () =>
  Effect.gen(function* () {
    const { add, harnesses, program } = yield* begun();
    yield* Effect.scoped(Effect.andThen(harnesses.know(program, ENGINE), add(NAME)));
    const [kept] = yield* harnesses.list;
    const refused = yield* Effect.flip(add(OTHER));
    expect(kept).toMatchObject({ name: NAME, state: READY, hasPlugin: false });
    expect([yield* harnesses.offered, yield* harnesses.there, yield* harnesses.kinds]).toEqual([[], [], []]);
    expect(refused).toMatchObject({ _tag: "Rejected", reason: { _tag: "Invalid" } });
  }),
);

it.effect("keeps its models while nobody can ask it, and says why", () =>
  Effect.gen(function* () {
    const { add, harnesses, program, says } = yield* begun();
    yield* harnesses.know(program, ENGINE);
    yield* add(NAME);
    says.clear();
    const now = yield* harnesses.look(NAME);
    expect(now.state).toMatchObject({ _tag: "Away", detail: expect.stringContaining("nobody answers") });
    expect(now.models).toHaveLength(2);
  }),
);

it.effect("is asked again by itself while its program is on its way", () =>
  Effect.gen(function* () {
    const { add, harnesses, program, says } = yield* begun();
    yield* harnesses.know(program, ENGINE);
    const { state } = yield* add(NAME, { _tag: "Getting", part: 0.25 });
    says.set("~/rowing", { _tag: "Getting", part: 0.75 });
    const further = yield* stateOf(harnesses, NAME).pipe(
      passing("3 seconds"),
      waitUntil("it to be further", (now) => now?._tag !== "Getting" || now.part !== 0.25),
    );
    says.set("~/rowing", READY);
    const now = yield* stateOf(harnesses, NAME).pipe(
      passing("3 seconds"),
      waitUntil("the program to be there", (one) => one?._tag !== "Getting"),
    );
    expect([state, further, now]).toEqual([{ _tag: "Getting", part: 0.25 }, { _tag: "Getting", part: 0.75 }, READY]);
  }),
);

it.effect("gets the version that Loft brings as its plugin starts, unless it is one's own", () =>
  Effect.gen(function* () {
    const { add, harnesses, program, says } = yield* begun();
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* harnesses.know(program, ENGINE);
        yield* add(NAME, OLD);
        yield* add(OTHER, OLD, "/usr/bin/oars");
      }),
    );
    says.set("~/rowing", READY).set("~/sculling", READY);
    yield* harnesses.know(program, ENGINE);
    yield* stateOf(harnesses, NAME).pipe(
      waitUntil("the new version", (state) => state?._tag === "Ready" && state.version === READY.version),
    );
    expect(yield* stateOf(harnesses, OTHER)).toEqual(OLD);
  }),
);

it.effect("gets nothing for one that is turned off, until that is on again", () =>
  Effect.gen(function* () {
    const { add, harnesses, here, program, says } = yield* begun();
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* harnesses.know(program, ENGINE);
        yield* add(NAME, OLD);
        yield* add(OTHER, OLD);
      }),
    );
    yield* here.turn(NAME, false);
    says.set(`~/${NAME}`, READY).set(`~/${OTHER}`, READY);
    const isNew = waitUntil(
      "the new version",
      (state: HarnessState | null | undefined) => state?._tag === "Ready" && state.version === READY.version,
    );
    yield* harnesses.know(program, ENGINE);
    yield* stateOf(harnesses, OTHER).pipe(isNew);
    expect(yield* stateOf(harnesses, NAME)).toEqual(OLD);
    yield* here.turn(NAME, true);
    yield* stateOf(harnesses, NAME).pipe(isNew);
  }),
);

it.effect("stays when its host is removed, and says so", () =>
  Effect.gen(function* () {
    const { add, environmentId, harnesses, here, program } = yield* begun();
    yield* harnesses.know(program, ENGINE);
    yield* add(NAME);
    here.environments.delete(environmentId);
    expect(yield* harnesses.look(NAME)).toMatchObject({
      state: { _tag: "Away", detail: "Its server no longer exists" },
    });
    expect(yield* harnesses.there).toMatchObject([{ name: NAME, environment: null }]);
  }),
);

it.effect("runs only on a host that is up by itself, and on none that is turned off", () =>
  Effect.gen(function* () {
    const { environmentId, harnesses, here, program } = yield* begun();
    yield* harnesses.know(program, ENGINE);
    const kept = yield* Effect.fromNullishOr(here.environments.get(environmentId));
    here.environments.set(environmentId, { ...kept, isTurnedOff: true });
    const refused = yield* Effect.flip(
      harnesses.save({ name: NAME, kind: OARS, environmentId, folder: null, program: null, repository: null }),
    );
    expect(refused).toMatchObject({ reason: { _tag: "Invalid" }, detail: `Nothing may run on ${kept.name}` });
    expect(yield* harnesses.list).toEqual([]);
  }),
);

it.live("shares its names with providers, also with those of variables", () =>
  Effect.gen(function* () {
    const { add, harnesses, program, providers } = yield* begun({ LOFT_OPENAI_API_KEY: "sk-from-a-variable" });
    yield* harnesses.know(program, ENGINE);
    const provider = input("http://127.0.0.1:9", { key: { _tag: "None" }, anyway: true });
    yield* add(NAME);
    yield* providers.save(OTHER, provider);
    const refused = [
      yield* Effect.flip(add(OTHER)),
      yield* Effect.flip(add(ProviderName.make("openai"))),
      yield* Effect.flip(providers.save(NAME, provider)),
    ];
    expect(refused).toMatchObject([
      { reason: { _tag: "NameTaken" } },
      { reason: { _tag: "NameTaken" } },
      { reason: { _tag: "NameTaken" } },
    ]);
  }),
);

it.effect("takes a newer version of the maker once that answers, until the plugin has come to a newer one", () =>
  Effect.gen(function* () {
    const { add, harnesses, program: tested, says, here } = yield* begun();
    const asked: Array<string | undefined> = [];
    const notes = { changes: "New oars" };
    const release = { publishedAt: "2026-12-01T12:00:00Z" };
    const program: HarnessProgram = {
      ...tested,
      newest: Effect.succeed({ tag: "3.0.0", notes, release }),
      look: (place) => {
        asked.push(place.version);
        return tested.look({ ...place, folder: `${place.folder}${place.version ?? ""}` });
      },
    };
    const newer = `~/${NAME}3.0.0`;
    const update = Effect.gen(function* () {
      const [one] = yield* harnesses.updates;
      const steps: Array<unknown> = [];
      yield* (yield* Effect.fromNullishOr(one)).update((...step) => Effect.sync(() => void steps.push(step)));
      return steps;
    });
    const versionNow = Effect.map(harnesses.there, ([one]) => one?.version);
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* harnesses.know(program, ENGINE);
        yield* add(NAME);
        yield* add(OTHER, READY, "/usr/bin/oars");
        expect(yield* harnesses.updates).toMatchObject([{ name: NAME, version: "2.1.0", newer: undefined }]);
        yield* harnesses.check;
        expect(yield* harnesses.updates).toMatchObject([
          { name: NAME, version: "2.1.0", newer: "3.0.0", notes, release },
        ]);

        // None of these is any use for agents.
        const others: ReadonlyArray<Said> = [
          { _tag: "Failed", detail: "It breaks." },
          { _tag: "SignedOut", version: "3.0.0" },
          READY,
        ];
        for (const state of others) {
          says.set(newer, state);
          expect(yield* Effect.flip(update)).toMatchObject({
            detail: expect.stringMatching(/^3\.0\.0 doesn't work there, so 2\.1\.0 stays\. /),
          });
          expect([yield* versionNow, yield* stateOf(harnesses, NAME)]).toEqual([undefined, READY]);
        }

        says.set(newer, { ...READY, version: "3.0.0" });
        expect(yield* update).toEqual([["Downloading"]]);
        expect(yield* versionNow).toBe("3.0.0");
        expect(yield* harnesses.updates).toMatchObject([
          { name: NAME, version: "3.0.0", newer: undefined, release: undefined },
        ]);
      }),
    );
    const isAsked = (version: string) =>
      Effect.gen(function* () {
        asked.length = 0;
        yield* harnesses.know({ ...program, version }, ENGINE);
        yield* harnesses.look(NAME);
        return { asked: new Set(asked), there: yield* versionNow };
      }).pipe(Effect.scoped);
    expect(yield* isAsked("2.5.0")).toEqual({ asked: new Set(["3.0.0"]), there: "3.0.0" });
    here.exceptions[`harnesses/${NAME}`] = "manual";
    expect(yield* isAsked("3.1.0")).toEqual({ asked: new Set(["3.0.0"]), there: "3.0.0" });
    delete here.exceptions[`harnesses/${NAME}`];
    expect(yield* isAsked("3.1.0")).toEqual({ asked: new Set([undefined]), there: undefined });
  }),
);

const names = (version: string) => [`rower-${version}-linux-x64.tar.gz`, `rower-${version}-darwin-arm64.tar.gz`];

it.effect("has the program of a repository in the release that was the newest, and takes a newer one from there", () =>
  Effect.gen(function* () {
    const { environmentId, harnesses, here, program: tested, says } = yield* begun();
    const placed: Array<HarnessPlace> = [];
    const program: HarnessProgram = {
      ...tested,
      look: (place) => {
        placed.push(place);
        return tested.look(place);
      },
    };
    const repository = {
      address: "https://gitlab.example.com/boats/rower",
      file: "rower-{version}-linux-x64.tar.gz",
      credential: null,
    };
    const save = (change: Partial<typeof repository> = {}) =>
      harnesses.save({
        name: NAME,
        kind: OARS,
        environmentId,
        folder: "~/rowing",
        program: null,
        repository: { ...repository, ...change },
      });
    /** The program itself says something else than its release. */
    says.set("~/rowing", READY);
    yield* harnesses.know(program, ENGINE);

    expect(yield* Effect.flip(save())).toMatchObject({ _tag: "NotFound", entity: "Repository" });
    here.releases.set(repository.address, { tag: "v1.0.0", names: ["rower.txt"] });
    expect(yield* Effect.flip(save())).toMatchObject({ detail: expect.stringContaining("has no file") });

    here.releases.set(repository.address, { tag: "v1.0.0", names: names("1.0.0") });
    yield* save();
    const [first] = placed;
    expect(first).toMatchObject({ program: null, version: expect.stringMatching(/^v1\.0\.0-[\da-f]+$/) });
    // It is Loft that gets it.
    expect(yield* Effect.flip(Effect.scoped(first?.given?.("oars", () => {}) ?? Effect.void))).toMatchObject({
      detail: `v1.0.0 of ${repository.address} for oars`,
    });
    yield* harnesses.check;
    expect(yield* harnesses.updates).toMatchObject([{ version: "1.0.0", newer: undefined }]);

    const notes = { changes: "New oars", page: "https://gitlab.example.com/boats/rower/-/releases/v1.1.0" };
    const release = { publishedAt: "2026-12-01T12:00:00Z", security: true };
    here.releases.set(repository.address, { tag: "v1.1.0", names: names("1.1.0"), notes, release });
    // That it is saved again as it was changes nothing of its version.
    yield* save();
    expect(placed.at(-1)?.version).toBe(first?.version);
    yield* harnesses.check;
    const [update] = yield* harnesses.updates;
    expect(update).toMatchObject({ version: "1.0.0", newer: "1.1.0", notes, release });
    yield* (yield* Effect.fromNullishOr(update)).update(() => Effect.void);
    expect(yield* harnesses.updates).toMatchObject([{ version: "1.1.0", newer: undefined }]);
    expect((yield* harnesses.there)[0]?.version).toMatch(/^v1\.1\.0-/);

    // The file for another system is another program, though its version is the same.
    const before = placed.at(-1)?.version;
    yield* save({ file: "rower-{version}-darwin-arm64.tar.gz" });
    expect(placed.at(-1)?.version).toMatch(/^v1\.1\.0-/);
    expect(placed.at(-1)?.version).not.toBe(before);
  }),
);

it.effect("keeps a pinned bundled version when its host goes away and the plugin gets newer", () =>
  Effect.gen(function* () {
    const { add, harnesses, program, says, here } = yield* begun();
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* harnesses.know(program, ENGINE);
        yield* add(NAME);
        here.exceptions[`harnesses/${NAME}`] = "manual";
        says.clear();
        yield* harnesses.look(NAME);
      }),
    );
    yield* harnesses.know({ ...program, version: "3.0.0" }, ENGINE);
    expect((yield* harnesses.there)[0]?.version).toBe(READY.version);
  }),
);
