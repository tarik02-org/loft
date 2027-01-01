import { expect, it } from "@effect/vitest";
import { CredentialRef } from "@loft/domain/Credential";
import type { Settings } from "@loft/domain/Settings";
import { changedBy } from "@loft/domain/SettingsChange";
import { ProviderId, TemplateId, TemplateName } from "@loft/domain/Template";
import type { NewTemplate, SaveTemplate, Template } from "@loft/domain/Template";
import { passing, waitUntil } from "@loft/domain/testing/waiting";
import { TEMPLATES, updatableId } from "@loft/domain/Updatable";
import { ALL_ZONES } from "@loft/domain/Zones";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";

import { Catalog } from "../src/catalog/Catalog.ts";
import { Changes } from "../src/changes/Changes.ts";
import { Credentials } from "../src/credentials/Credentials.ts";
import { CredentialUses } from "../src/credentials/CredentialUses.ts";
import { MachineTemplates } from "../src/machines/MachineTemplates.ts";
import { TemplateImages } from "../src/machines/TemplateImages.ts";
import { TemplateImagesLive } from "../src/machines/TemplateImagesLive.ts";
import { AllUpdates } from "../src/updates/AllUpdates.ts";
import { AllUpdatesLive } from "../src/updates/AllUpdatesLive.ts";
import { imageRegistry } from "./support/fakes/imageRegistry.ts";

const ID = TemplateId.make("box");

/** A template that follows `nightly` of a registry of its own, which stands for `nightly-1` at first. */
const makeHere = Effect.gen(function* () {
  const registry = yield* imageRegistry;
  registry.release("nightly-1");
  const { repository } = registry;
  const keychain = { password: "secret" };
  let settings: Settings = {};
  let template: Template | undefined;
  const services = yield* Layer.build(
    Layer.provideMerge(TemplateImagesLive, AllUpdatesLive).pipe(
      Layer.provide([
        Layer.mock(Changes, { server: "here", tell: () => Effect.void }),
        Layer.mock(Catalog, {
          settings: Effect.sync(() => settings),
          changeSettings: (change) =>
            Effect.sync(() => {
              settings = changedBy(settings, change);
            }),
        }),
        Layer.mock(Credentials, {
          read: () =>
            Effect.sync(() => ({ _tag: "Login", username: "kim", password: Redacted.make(keychain.password) })),
        }),
        Layer.mock(CredentialUses, { record: () => Effect.void }),
        Layer.mock(MachineTemplates, {
          list: Effect.sync(() => (template === undefined ? [] : [template])),
          changeImage: ({ image, follows }, to) =>
            Effect.sync(() => {
              const isSo = template?.image === image && template.follows === follows;
              template = template === undefined || !isSo ? template : { ...template, image: to };
              return isSo;
            }),
        }),
      ]),
    ),
  );
  const images = yield* Effect.provideContext(TemplateImages, services);
  const updates = yield* Effect.provideContext(AllUpdates, services);
  yield* updates.add(images.updates);
  const said: SaveTemplate = {
    name: TemplateName.make("box"),
    zones: ALL_ZONES,
    provider: ProviderId.make("p"),
    image: `${repository}:nightly`,
    cpus: 1,
    memoryMb: 512,
    setup: "",
    folders: ["~/work"],
    retention: {},
    login: CredentialRef.make("loft/registry"),
    followsTag: true,
  };
  const keep = Effect.fnUntraced(function* (input: SaveTemplate) {
    const kept: NewTemplate = yield* images.pinned(input, template);
    template = { id: ID, ...kept };
    return kept;
  });
  const { followsTag: _followsTag, ...still } = said;
  return {
    ...registry,
    keychain,
    updates,
    save: (change: Partial<SaveTemplate> = {}) => keep({ ...said, ...change }),
    /** Without following anything. */
    saveStill: (image: string) => keep({ ...still, image }),
    pin: (build: string) => `${repository}:${build}@${registry.digestFor(build)}`,
    image: () => template?.image,
    alsoSave: images.pinned(said),
    /** As another server writes it. */
    become: (image: string) => {
      template = template === undefined ? undefined : { ...template, image };
    },
    thing: Effect.map(updates.now, ({ things }) => things.find(({ kind }) => kind === TEMPLATES)),
  };
});

it.effect("has the build that its tag stands for, by the login of its registry, until it is updated", () =>
  Effect.gen(function* () {
    const { save, saveStill, release, pin, image, updates, thing, asked } = yield* makeHere;
    expect(yield* save()).toMatchObject({ image: pin("nightly-1"), follows: "nightly" });
    const still = yield* saveStill(pin("nightly-1"));
    expect(still).toMatchObject({ image: pin("nightly-1") });
    expect(still).not.toHaveProperty("follows");
    expect(yield* thing).toBeUndefined();
    yield* save();
    release("nightly-2");
    // Another change of it brings no newer image along.
    expect(yield* save({ setup: "true" })).toMatchObject({ image: pin("nightly-1") });
    expect(yield* thing).toMatchObject({ version: "nightly-1", newer: null, problem: null });
    yield* updates.check;
    expect(yield* thing).toMatchObject({ version: "nightly-1", newer: "nightly-2", problem: null });
    expect(image()).toBe(pin("nightly-1"));
    yield* updates.start(updatableId(TEMPLATES, ID), { isNow: false });
    yield* thing.pipe(waitUntil("the newer one", (one) => one?.version === "nightly-2"));
    expect(yield* thing).toMatchObject({ newer: null, problem: null });
    expect(image()).toBe(pin("nightly-2"));
    // What it has already is asked for by its digest alone.
    asked.length = 0;
    yield* updates.check;
    expect(asked).toEqual(["HEAD nightly"]);
  }),
);

it.effect("knows what it heard as one was saved, and offers nothing older", () =>
  Effect.gen(function* () {
    const { save, saveStill, release, pin, updates, thing, become, alsoSave } = yield* makeHere;
    yield* save();
    release("nightly-2");
    yield* updates.check;
    expect(yield* thing).toMatchObject({ newer: "nightly-2" });
    release("nightly-3");
    // Another one that follows the same tag.
    expect(yield* alsoSave).toMatchObject({ image: pin("nightly-3") });
    expect(yield* thing).toMatchObject({ version: "nightly-1", newer: "nightly-3" });
    yield* saveStill(pin("nightly-1"));
    expect(yield* save()).toMatchObject({ image: pin("nightly-3") });
    expect(yield* thing).toMatchObject({ version: "nightly-3", newer: null });
    // Only another server has heard of this one.
    become(pin("nightly-4"));
    expect(yield* thing).toMatchObject({ version: "nightly-4", newer: null });
    release("nightly-5");
    yield* updates.check;
    expect(yield* thing).toMatchObject({ newer: "nightly-5" });
  }),
);

it.effect("keeps the later of two answers, whichever comes first", () =>
  Effect.gen(function* () {
    const { save, release, held, updates, thing, asked } = yield* makeHere;
    yield* save();
    release("nightly-2");
    const goOn = yield* Deferred.make<void>();
    held.set("nightly-2", goOn);
    asked.length = 0;
    const slow = yield* Effect.forkChild(updates.check, { startImmediately: true });
    yield* Effect.sync(() => asked).pipe(
      waitUntil("the slow one to ask what it is called", (all) => all.includes("GET image-of-nightly-2")),
    );
    release("nightly-3");
    yield* updates.check;
    expect(yield* thing).toMatchObject({ newer: "nightly-3" });
    yield* Deferred.succeed(goOn, undefined);
    yield* Fiber.join(slow);
    expect(yield* thing).toMatchObject({ newer: "nightly-3" });
  }),
);

it.effect("follows a registry to another address as it has asked, and stays signed in there", () =>
  Effect.gen(function* () {
    const { save, state, pin, asked } = yield* makeHere;
    state.redirectsTags = true;
    expect(yield* save()).toMatchObject({ image: pin("nightly-1") });
    expect(asked.slice(0, 2)).toEqual(["HEAD nightly", "HEAD nightly-1"]);
  }),
);

it.effect("doesn't take a registry that says nothing for one that has nothing newer", () =>
  Effect.gen(function* () {
    const { save, release, state, keychain, updates, thing, image, pin } = yield* makeHere;
    yield* save();
    keychain.password = "old";
    yield* updates.check;
    expect(yield* thing).toMatchObject({ newer: null, problem: expect.stringContaining("doesn't let kim read") });
    keychain.password = "secret";
    state.isAway = true;
    yield* updates.check;
    expect(yield* thing).toMatchObject({ newer: null, problem: expect.stringContaining("answered 503") });
    expect(image()).toBe(pin("nightly-1"));
    expect(yield* Effect.flip(save({ image: "127.0.0.1:1/kim/box:nightly" }))).toMatchObject({
      reason: { _tag: "Unavailable" },
    });
    state.isAway = false;
    release("nightly-2");
    yield* updates.check;
    state.isAway = true;
    yield* updates.check;
    // What it said before still holds.
    expect(yield* thing).toMatchObject({ newer: "nightly-2" });
  }),
);

it.effect("has the digest alone where nobody can say what the build is called, and refuses a name that is none", () =>
  Effect.gen(function* () {
    const { save, state, digestFor, repository } = yield* makeHere;
    state.filesAt = "http://[";
    expect(yield* save()).toMatchObject({ image: `${repository}@${digestFor("nightly-1")}` });
    for (const image of [`${repository}/../other:nightly`, `${repository}:..`]) {
      expect(yield* Effect.flip(save({ image }))).toMatchObject({
        reason: { _tag: "Invalid" },
        detail: expect.stringContaining("isn't the name of an image"),
      });
    }
  }),
);

it.effect("looks by itself, and installs only where that was chosen", () =>
  Effect.gen(function* () {
    const { save, release, updates, thing, image, pin, asked } = yield* makeHere;
    yield* save();
    release("nightly-2");
    yield* updates.say(TEMPLATES, "off");
    asked.length = 0;
    yield* Effect.void.pipe(passing("1 day"));
    // Whatever was asked by itself was asked before this.
    yield* updates.check;
    expect(asked.filter((one) => one === "HEAD nightly")).toHaveLength(1);
    release("nightly-3");
    yield* updates.say(TEMPLATES, "tell");
    // Once: a question that is on its way would run out of time.
    yield* TestClock.adjust("1 hour");
    yield* thing.pipe(waitUntil("the news", (one) => one?.newer === "nightly-3"));
    expect(image()).toBe(pin("nightly-1"));
    yield* updates.say(TEMPLATES, "itself");
    yield* Effect.sync(image).pipe(
      passing("5 minutes"),
      waitUntil("the newer one", (now) => now === pin("nightly-3")),
    );
  }),
);
