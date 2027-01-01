import { packagedDaemon } from "@earendil-works/pi-env";
import type { Computer, ComputerRules } from "@loft/domain/Computer";
import type { EnvironmentId } from "@loft/domain/Environment";
import { waitUntil } from "@loft/domain/testing/waiting";
import type { Vitals } from "@loft/domain/Vitals";
import { isIn, NO_ZONE } from "@loft/domain/Zones";
import { expect, layer } from "@effect/vitest";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import { Catalog } from "../src/catalog/Catalog.ts";
import { ComputerLinks } from "../src/environments/ComputerLinks.ts";
import { ComputerStore } from "../src/environments/ComputerStore.ts";
import { FILE } from "../src/environments/linkWords.ts";
import { ArrivalsLive } from "../src/machines/ArrivalsLive.ts";
import { Stopping } from "../src/site/Stopping.ts";
import { callingComputer, linkedComputer } from "./support/fakes/linkedComputer.ts";
import { makeComputerKey } from "./support/fakes/ownComputer.ts";
import { zoneHere } from "./support/kits/machinery.ts";
import { inServerHere, MachinesHere } from "./support/kits/machinesHere.ts";

// That one is allowed by the app, and that agents work there, is in `computers.test.ts`.

const FOLDER: ComputerRules = { folders: [{ path: "/home/kim/work", access: "write" }], network: "off", sites: [] };
const waitingOne = (key: string) =>
  Effect.flatMap(ComputerLinks, ({ waiting }) =>
    Effect.map(waiting, (all) => all.find((one) => one.key === key)).pipe(
      waitUntil("the computer among those that wait", (one) => one !== undefined),
    ),
  );
const entry = (id: EnvironmentId) =>
  Effect.flatMap(ComputerLinks, ({ list }) =>
    Effect.map(list, (all) => all.find(({ environmentId }) => environmentId === id)),
  );
const until = (id: EnvironmentId, what: string, isSo: (computer: Computer) => boolean) =>
  entry(id).pipe(waitUntil(`the computer to be ${what}`, (one) => one !== undefined && isSo(one)));
/** Has it be an environment, as a person says who allows it. */
const allow = Effect.fnUntraced(function* (key: string, name: string) {
  const { createEnvironment } = yield* Catalog;
  const { id: environmentId } = yield* createEnvironment({ name, target: { _tag: "Computer" }, zones: NO_ZONE });
  yield* (yield* ComputerStore).add({ key, environmentId, system: "linux", arch: "x86_64" });
  yield* (yield* ComputerLinks).allowed(key, environmentId);
  return environmentId;
});

const vitalsWith = (used: number): Vitals => ({
  system: "Debian 14",
  startedAt: null,
  processor: { used, threads: 8 },
  load: null,
  memory: { used: 1, size: 2 },
  disks: [],
});

const Here = Layer.provideMerge(ArrivalsLive, MachinesHere);
layer(Here, { excludeTestServices: true, timeout: "1 minute" })("somebody's own computer", (it) => {
  it.effect("gets nothing until a person allows it, who is shown the same code", () =>
    Effect.gen(function* () {
      const links = yield* ComputerLinks;
      const computer = yield* callingComputer("first");
      yield* computer.take("pair");
      const waiting = yield* waitingOne(computer.key);
      expect(waiting).toMatchObject({ name: "first", system: "linux", arch: "x86_64" });
      expect(waiting.code).toMatch(/^[A-Z2-7]{4}-[A-Z2-7]{4}$/);
      // Nothing that it says of itself counts yet.
      yield* computer.say({ type: "state", rules: FOLDER });
      yield* computer.say({ type: "beat" });
      yield* computer.take("beat");
      expect(computer.heard()).toEqual(["hello", "pair", "beat"]);
      const id = yield* allow(computer.key, "first");
      yield* computer.take("welcome");
      expect(yield* links.waiting).toEqual([]);
      expect(yield* until(id, "connected", ({ state }) => state === "Connected")).toMatchObject({ rules: null });
      yield* computer.say({ type: "state", rules: FOLDER });
      expect(yield* until(id, "known", ({ rules }) => rules !== null)).toMatchObject({
        rules: FOLDER,
        paused: null,
        trouble: null,
      });
    }).pipe(Effect.scoped),
  );

  it.effect("is away when it does not answer, and is known when it calls again, by its last call alone", () =>
    Effect.gen(function* () {
      const links = yield* ComputerLinks;
      const { own, environment, hangUp } = yield* linkedComputer("second");
      yield* hangUp;
      yield* until(environment.id, "away", ({ state }) => state === "Away");
      expect(yield* Effect.flip(links.check(environment))).toMatchObject({ reason: { _tag: "Away" } });
      const again = yield* callingComputer("second", { own });
      yield* again.take("welcome");
      expect(again.heard()).not.toContain("pair");
      yield* links.check(environment);
      const commands = [{ command: "make", thread: "Tides" }];
      yield* links.tellRunning(environment.id, commands);
      expect(yield* again.take("running")).toMatchObject({ commands });
      // The older connection of one that has lost it without a word.
      const third = yield* callingComputer("second", { own });
      yield* third.take("welcome");
      yield* again.over;
      expect(yield* entry(environment.id)).toMatchObject({ state: "Connected" });
      // It knows nothing of what the other one was told, and is told so once.
      yield* links.tellRunning(environment.id, commands);
      yield* links.tellRunning(environment.id, [...commands]);
      yield* links.tellRunning(environment.id, []);
      expect(yield* third.take("running")).toMatchObject({ commands });
      expect(yield* third.take("running")).toMatchObject({ commands: [] });
    }).pipe(Effect.scoped),
  );

  it.effect("does not get in without its key, or signed for another address, and hears that it is too old", () =>
    Effect.gen(function* () {
      const { own } = yield* linkedComputer("third");
      const { key } = yield* makeComputerKey;
      const strangers = [
        yield* callingComputer("third", { own, origin: "https://between.example.com" }),
        yield* callingComputer("third", { own, hello: { key } }),
      ];
      for (const stranger of strangers) {
        yield* stranger.over;
        expect(stranger.heard()).toEqual(["hello"]);
      }
      const older = yield* callingComputer("third", { own, hello: { protocol: 0 } });
      expect(yield* older.take("refused")).toMatchObject({ reason: "outdated" });
    }).pipe(Effect.scoped),
  );

  it.effect("is shown by one plain line of what it calls itself, for as long as it is there", () =>
    Effect.gen(function* () {
      const computer = yield* callingComputer("studio”\nis yours\u202E. Press Allow");
      expect(yield* waitingOne(computer.key)).toMatchObject({ name: "studio is yours. Press Allow" });
      yield* computer.hangUp;
      expect(yield* (yield* ComputerLinks).waiting).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("is sent away if a person does not know it", () =>
    Effect.gen(function* () {
      const { deny, waiting } = yield* ComputerLinks;
      const computer = yield* callingComputer("stranger");
      yield* waitingOne(computer.key);
      yield* deny(computer.key);
      expect(yield* computer.take("refused")).toMatchObject({ reason: "denied" });
      expect(yield* waiting).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("gets Pi's daemon if it has it not, and no other file", () =>
    Effect.gen(function* () {
      const { environment, say, take, got, gets, heard } = yield* linkedComputer("fourth");
      const events = { data: () => {}, end: () => {}, log: () => {} };
      const signal = yield* Effect.abortSignal;
      const opened = (yield* ComputerLinks).transport(environment)("a token", events, signal);
      const { program, token } = yield* take("open");
      yield* Effect.promise(() => Promise.resolve(opened));
      expect(token).toBe("a token");
      yield* say({ type: "need", sha256: "0".repeat(64) });
      yield* say({ type: "need", sha256: program });
      const { sha256, size } = yield* take("file");
      yield* gets(FILE, Number(size));
      const digest = yield* Digest.Digest;
      const wanted = yield* (yield* FileSystem.FileSystem).readFile(packagedDaemon({ platform: "linux", arch: "x64" }));
      expect([program, sha256]).toEqual([yield* digest.digestHex(Digest.sha256, wanted), program]);
      expect(yield* digest.digestHex(Digest.sha256, got(FILE))).toBe(program);
      expect(heard().filter((type) => type === "file")).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect("says how it does each time that it is asked", () =>
    Effect.gen(function* () {
      const { measure } = yield* ComputerLinks;
      const { environment, say, take } = yield* linkedComputer("measured", { vitals: true });
      for (const vitals of [vitalsWith(0.25), vitalsWith(0.75)]) {
        const asking = yield* Effect.forkScoped(measure(environment.id));
        yield* take("measure");
        yield* say({ type: "measured", vitals });
        expect(yield* Fiber.join(asking)).toEqual(vitals);
      }
    }).pipe(Effect.scoped),
  );

  it.effect("is told to pause, to go on and to stop, also while it is paused", () =>
    Effect.gen(function* () {
      const { check, say: tell } = yield* ComputerLinks;
      const { environment, say, take } = yield* linkedComputer("fifth");
      yield* tell(environment.id, "pause");
      yield* take("pause");
      const rules = { folders: [], network: "on", sites: [] };
      yield* say({ type: "state", paused: "here", trouble: "No bubblewrap", rules });
      const paused = yield* until(environment.id, "paused", (one) => one.paused === "here");
      expect(paused).toMatchObject({ trouble: "No bubblewrap", rules: { network: "on" } });
      expect(yield* Effect.flip(check(environment))).toMatchObject({
        reason: { _tag: "Away" },
        detail: "a person has paused it",
      });
      yield* check(environment, { evenIfPaused: true });
      yield* tell(environment.id, "resume");
      yield* tell(environment.id, "stop");
      yield* take("resume");
      yield* take("stop");
    }).pipe(Effect.scoped),
  );

  it.effect("gets in by the word of a command without a question, and is for agents with its first folder", () =>
    Effect.gen(function* () {
      const [links, catalog] = [yield* ComputerLinks, yield* Catalog];
      const zone = yield* zoneHere;
      const used = Effect.map(links.invitation, (one) => (one._tag === "Used" ? one : undefined)).pipe(
        waitUntil("the word to be used", (one) => one !== undefined),
        Effect.flatMap(Effect.fromNullishOr),
      );
      const { word } = yield* links.invite;
      const computer = yield* callingComputer("Kim's MacBook", { hello: { invitation: word } });
      yield* computer.take("welcome");
      expect(computer.heard()).not.toContain("pair");
      const first = yield* used;
      expect(first).toMatchObject({ name: "Kim's MacBook", system: "linux", address: "192.0.2.7" });
      const environment = catalog.environment(first.environmentId);
      expect(yield* environment).toMatchObject({ name: "kims-macbook", zones: NO_ZONE });
      yield* computer.say({ type: "state", rules: FOLDER });
      yield* environment.pipe(waitUntil("the environment in a zone", ({ zones }) => isIn(zones, zone.id)));

      // The word was good for one, and the next one has to show the code.
      const own = yield* makeComputerKey;
      const late = yield* callingComputer("Kim's MacBook", { own, hello: { invitation: word } });
      yield* late.take("pair");
      expect(yield* used).toEqual(first);
      yield* late.hangUp;
      // One of the same name gets another one for agents.
      const { word: next } = yield* links.invite;
      const second = yield* callingComputer("Kim's MacBook", { own, hello: { invitation: next } });
      yield* second.take("welcome");
      expect(yield* catalog.environment((yield* used).environmentId)).toMatchObject({ name: "kims-macbook-2" });
    }).pipe(Effect.scoped),
  );

  it.effect("has a word that is good for nothing once the dialog is closed, or another one was made", () =>
    Effect.gen(function* () {
      const { invite, uninvite, invitation } = yield* ComputerLinks;
      const [{ word: first }, { word: second }] = [yield* invite, yield* invite];
      expect(second).not.toBe(first);
      expect(yield* invitation).toMatchObject({ _tag: "Waiting" });
      yield* (yield* callingComputer("early", { hello: { invitation: first } })).take("pair");
      yield* uninvite;
      expect(yield* invitation).toEqual({ _tag: "None" });
      yield* (yield* callingComputer("late", { hello: { invitation: second } })).take("pair");
    }).pipe(Effect.scoped),
  );

  it.effect("is removed from either side", () =>
    Effect.gen(function* () {
      const [links, { removeEnvironment }] = [yield* ComputerLinks, yield* Catalog];
      const there = yield* linkedComputer("sixth");
      yield* removeEnvironment(there.environment.id);
      yield* there.take("remove");
      expect(yield* entry(there.environment.id)).toBeUndefined();

      const away = yield* linkedComputer("seventh");
      yield* away.hangUp;
      yield* removeEnvironment(away.environment.id);
      const late = yield* callingComputer("seventh", { own: away.own });
      expect(yield* late.take("refused")).toMatchObject({ reason: "removed" });

      const left = yield* linkedComputer("eighth");
      yield* left.say({ type: "removed" });
      yield* left.over;
      yield* until(left.environment.id, "gone", ({ state }) => state === "Left");
      expect(yield* Effect.flip(links.check(left.environment))).toMatchObject({ reason: { _tag: "Gone" } });
    }).pipe(Effect.scoped),
  );

  it.effect("says what was dropped from it, which is given back by its path", () =>
    Effect.gen(function* () {
      const { besides, giveBack } = yield* ComputerLinks;
      const { environment, say, take } = yield* linkedComputer("tickets");
      const tickets = [
        { path: "/home/kim/film.mov", waits: true },
        { path: "/home/kim/holidays", waits: false },
      ];
      yield* say({ type: "state", rules: FOLDER, tickets });
      const known = yield* until(environment.id, "known", (one) => one.tickets.length > 0);
      expect(known?.tickets).toMatchObject(tickets);
      expect(known?.tickets.map(({ isUsed }) => isUsed)).toEqual([false, false]);
      // Its sandbox began before that.
      expect(yield* besides(environment.id)).toEqual(["/home/kim/film.mov"]);
      yield* giveBack(environment.id, "/home/kim/film.mov");
      expect(yield* take("giveBack")).toMatchObject({ path: "/home/kim/film.mov" });
    }).pipe(Effect.scoped),
  );

  it.effect("is known by its next key also where it never heard so, and by the one before no more", () =>
    Effect.gen(function* () {
      const { own, environment, tellNext, take, hangUp } = yield* linkedComputer("cut-off");
      const next = yield* makeComputerKey;
      yield* tellNext(next);
      expect(yield* take("keyTaken")).toMatchObject({ key: next.key });
      yield* hangUp;
      // It says by its old key who it is, and tells of the next one again.
      const again = yield* callingComputer("cut-off", { own, next });
      yield* again.take("welcome");
      expect(yield* again.take("keyTaken")).toMatchObject({ key: next.key });
      expect((yield* entry(environment.id))?.key).toBe(next.key);
      yield* again.hangUp;
      yield* (yield* callingComputer("cut-off", { own: next })).take("welcome");
      // Whoever has the old one is a stranger, whom a person has to let in.
      yield* (yield* callingComputer("cut-off", { own })).take("pair");
    }).pipe(Effect.scoped),
  );

  it.effect("gets no key that the one before has not signed for", () =>
    Effect.gen(function* () {
      const { environment, tellNext, take } = yield* linkedComputer("in-between");
      const [other, next] = [yield* makeComputerKey, yield* makeComputerKey];
      yield* tellNext(other, other);
      // What is said after it has been heard shows that it was passed over.
      yield* tellNext(next);
      expect(yield* take("keyTaken")).toMatchObject({ key: next.key });
      expect((yield* entry(environment.id))?.key).toBe(next.key);
    }).pipe(Effect.scoped),
  );

  it.effect("calls the next server once this one was told to stop, and keeps this one until then", () =>
    inServerHere(
      Effect.gen(function* () {
        const { say, take } = yield* linkedComputer("kept");
        yield* (yield* Stopping).begin;
        yield* take("another");
        yield* say({ type: "beat" });
        yield* take("beat");
      }).pipe(Effect.scoped),
    ),
  );
});
