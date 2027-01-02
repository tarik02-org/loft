import { expect, layer } from "@effect/vitest";
import { USUAL_ROOM } from "@loft/domain/Room";
import type { SaidRoom } from "@loft/domain/Room";
import { waitUntil } from "@loft/domain/testing/waiting";
import { fileOf, inRelease, RUNTIME } from "@loft/plugin-microsandbox/Runtime";
import { PLUGIN } from "@loft/plugin-microsandbox/Server";
import { Runtimes } from "@loft/plugin-microsandbox/server/Runtimes";
import { Servers } from "@loft/plugin-microsandbox/server/Servers";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import { EnvironmentProviders } from "../src/environments/EnvironmentProviders.ts";
import { TurnedOff } from "../src/equipment/TurnedOff.ts";
import { Machines } from "../src/machines/Machines.ts";
import { arrived, endMachines, machine, MISSING_IMAGE, using } from "./support/kits/machinery.ts";
import {
  added,
  boxOn,
  isHere,
  MicrosandboxHere,
  programHere,
  programsKept,
  releasesFrom,
  serverOf,
  statusOf,
  wordOf,
} from "./support/kits/microsandboxHere.ts";
import { ASLEEP_BYTES } from "./support/kits/microsandboxKit.ts";
import { agentHere } from "./support/kits/terminalsHere.ts";
import { echoes, throughPort } from "./support/ports.ts";

const AWAY: unknown = expect.stringMatching(
  /^kvm, the server that runs these sandboxes, hasn't answered since \d{4}-\d\d-\d\d \d\d:\d\d UTC\./,
);

endMachines();

// That the plugin has all this in a Loft is in `microsandbox.test.ts`.

layer(MicrosandboxHere, { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("adds a server by the word of the command, once, and knows it by its key from then on", () =>
    Effect.gen(function* () {
      const [program, stranger] = [yield* programHere, yield* programHere];
      const invitation = yield* wordOf;
      expect(invitation).toMatch(/^[\da-f]{32}$/);
      // Nobody passes on what another address was told, nor comes with a word that is none.
      for (const says of [{ invitation, origin: "https://other.example.com" }, { invitation: "0".repeat(32) }, {}]) {
        expect(yield* (yield* program.stay(says)).word).toBe("refuse");
      }
      expect(yield* (yield* program.stay({ invitation, protocol: 99 })).word).toBe("refuse");
      const first = yield* program.stay({ invitation });
      expect(yield* first.word).toBe("welcome");
      expect(yield* (yield* stranger.stay({ invitation })).word).toBe("refuse");
      yield* first.gone;
      const again = yield* program.stay();
      expect(yield* again.word).toBe("welcome");
      yield* again.gone;
    }),
  );

  it.effect("has the limits that a person has set, now and once it has called again", () =>
    Effect.gen(function* () {
      const { program, first, id } = yield* added;
      const most = { cpus: 2, diskGb: 64 };
      const shown = Effect.map((yield* Machines).providers, (all) => all.find((one) => one.id === id)?.most);
      expect(yield* shown).toEqual({});
      yield* (yield* Servers).limit(id, { most, together: null, room: USUAL_ROOM });
      expect(yield* shown).toEqual(most);
      yield* first.gone;
      expect(yield* shown).toEqual(most);
      const again = yield* program.stay();
      expect(yield* again.word).toBe("welcome");
      yield* isHere(id);
      expect(yield* shown).toEqual(most);
      yield* (yield* Servers).limit(id, { most: {}, together: null, room: USUAL_ROOM });
      expect(yield* shown).toEqual({});
      yield* again.gone;
    }),
  );

  it.effect("keeps as much of a server's disk free as a person has said, or nothing", () =>
    Effect.gen(function* () {
      const { program, first, id } = yield* added;
      const { limit } = yield* Servers;
      const kept = Effect.map((yield* EnvironmentProviders).get(id), ({ keepsFree }) => keepsFree);
      expect(yield* kept).toMatchObject({ belowGb: null, untilGb: null });
      const said = (room: Partial<SaidRoom>) =>
        limit(id, { most: {}, together: null, room: { ...USUAL_ROOM, ...room } });
      yield* said({ belowGb: 100, untilGb: 150 });
      expect(yield* Effect.flip(said({ belowGb: 100, untilGb: 100 }))).toMatchObject({ reason: { _tag: "Invalid" } });
      yield* first.gone;
      const again = yield* program.stay();
      yield* again.word;
      yield* isHere(id);
      expect(yield* kept).toMatchObject({ belowGb: 100, untilGb: 150 });
      yield* said({ isKept: false, belowGb: 100 });
      expect(yield* kept).toBeUndefined();
      expect((yield* serverOf(id))?.room).toEqual({ isKept: false, belowGb: 100, untilGb: null });
      yield* again.gone;
    }),
  );

  it.effect("tells a computer that somebody works at what all of its sandboxes may have, before it asks for one", () =>
    Effect.gen(function* () {
      const { program, first, id } = yield* added;
      const nothing = { awake: null, cpus: null, memoryMb: null, diskGb: null };
      yield* first.gone;
      const usual = { cpus: 8, memoryMb: 48 * 1024, diskGb: null };
      const pc = yield* program.stay({ system: "windows", usual });
      expect([yield* pc.word, yield* pc.word]).toEqual(["welcome", "limits null null null"]);
      yield* isHere(id);
      expect(yield* serverOf(id)).toMatchObject({
        system: "windows",
        together: { said: nothing, usual, isComputer: true },
      });
      const said = { awake: 5, cpus: 4, memoryMb: 16 * 1024, diskGb: 100 };
      yield* (yield* Servers).limit(id, { most: {}, together: said, room: USUAL_ROOM });
      expect(yield* pc.word).toBe("limits 4 16384 100");
      const together = Effect.map((yield* EnvironmentProviders).get(id), (provider) => provider.together);
      expect(yield* together).toEqual({ sandboxes: 5, cpus: 4, memoryMb: 16 * 1024 });
      yield* pc.gone;
      // One that knows nothing of them takes nothing away.
      yield* (yield* Servers).limit(id, { most: { cpus: 2 }, together: null, room: USUAL_ROOM });
      const again = yield* program.stay({ system: "windows", usual, trouble: "Its drive is almost full" });
      expect([yield* again.word, yield* again.word]).toEqual(["welcome", "limits 4 16384 100"]);
      yield* isHere(id);
      expect((yield* statusOf(id))?.state).toMatchObject({ says: "Needs attention", why: "Its drive is almost full" });
      yield* again.gone;
    }),
  );

  it.effect("lets sandboxes of a server have three quarters of its memory, or what a person says", () =>
    Effect.gen(function* () {
      const { program, first, id } = yield* added;
      const together = Effect.map((yield* EnvironmentProviders).get(id), (provider) => provider.together);
      // It has 4 GB, of which 2 GB stay for Loft and whatever else is there.
      expect(yield* together).toEqual({ usualMemoryMb: 2048 });
      expect(yield* serverOf(id)).toMatchObject({ together: { usual: { memoryMb: 2048 }, isComputer: false } });
      const said = { awake: 12, cpus: null, memoryMb: 3072, diskGb: null };
      yield* (yield* Servers).limit(id, { most: {}, together: said, room: USUAL_ROOM });
      expect(yield* together).toEqual({ sandboxes: 12, memoryMb: 3072 });
      yield* first.gone;
      const again = yield* program.stay();
      yield* again.word;
      yield* isHere(id);
      expect(yield* together).toEqual({ sandboxes: 12, memoryMb: 3072 });
      yield* again.gone;
    }),
  );

  it.effect("lets nobody in whom somebody else has answered with a key of their own", () =>
    Effect.gen(function* () {
      const program = yield* programHere;
      const invitation = yield* wordOf;
      const [own, other] = ["b3du", "b3RoZXI="];
      // One in between has a connection to each side, and passes on what they say.
      for (const says of [{ pin: other, answeredWith: own }, { pin: other }, { answeredWith: own }]) {
        expect(yield* (yield* program.stay({ invitation, ...says })).word).toBe("refuse");
      }
      const first = yield* program.stay({ invitation, pin: own, answeredWith: own });
      expect(yield* first.word).toBe("welcome");
      yield* first.gone;
    }),
  );

  it.effect(
    "has a program make another key once its own is old, or a person wants it, and knows the old one no more",
    () =>
      Effect.gen(function* () {
        const { program, first, id } = yield* added;
        yield* first.gone;
        const before = program.key();
        const asBefore = yield* program.copy;
        const old = yield* program.stay({ wantsNewKey: true });
        expect([yield* old.word, yield* old.word]).toEqual(["welcome", "keyTaken"]);
        const second = program.key();
        expect(second).not.toBe(before);

        yield* (yield* Servers).newKey(id);
        expect(program.key()).not.toBe(second);
        yield* old.gone;
        const again = yield* program.stay();
        expect(yield* again.word).toBe("welcome");
        // It is the same server, with all that it has.
        yield* isHere(id);
        yield* again.gone;
        yield* asBefore;
        expect(yield* (yield* program.stay()).word).toBe("refuse");
      }),
  );

  it.effect("knows a program by its next key also where that never heard so", () =>
    Effect.gen(function* () {
      const { program, first, id } = yield* added;
      yield* first.gone;
      const before = program.key();
      const deaf = yield* program.stay({ wantsNewKey: true, isDeaf: true });
      expect([yield* deaf.word, yield* deaf.word]).toEqual(["welcome", "keyTaken"]);
      yield* deaf.gone;
      expect(program.key()).toBe(before);
      const again = yield* program.stay();
      expect([yield* again.word, yield* again.word]).toEqual(["welcome", "keyTaken"]);
      expect(program.key()).not.toBe(before);
      expect(yield* serverOf(id)).toMatchObject({ state: "Here" });
      yield* again.gone;
    }),
  );

  it.effect("gives no word any more once the dialog is closed", () =>
    Effect.gen(function* () {
      const program = yield* programHere;
      const invitation = yield* wordOf;
      yield* (yield* Servers).uninvite;
      expect(yield* (yield* program.stay({ invitation })).word).toBe("refuse");
    }),
  );

  it.effect("makes environments there, where agents work, and which sleep and wake", () =>
    Effect.gen(function* () {
      const { id, first } = yield* added;
      const made = yield* boxOn(id, { setup: "echo ready > ~/work/setup" });
      const agent = yield* agentHere();
      yield* arrived(made.id, "hot");
      const read = yield* agent.run(made, "cat ~/work/setup; echo why >&2; exit 3");
      expect(read).toMatchObject({ exitCode: 3 });
      expect(read.text).toMatch(/ready\s+why/);
      const machines = yield* Machines;
      yield* machines.update(made.id, { wanted: "cold" });
      expect(yield* arrived(made.id, "cold")).toMatchObject({ problem: null });
      yield* machines.update(made.id, { wanted: "hot" });
      expect(yield* arrived(made.id, "hot")).toMatchObject({ problem: null });
      expect(yield* agent.run(made, "cat ~/work/setup")).toMatchObject({ text: "ready" });
      yield* first.gone;
    }),
  );

  it.effect("runs programs there with all that they say and how they ended, and knows what sleeps", () =>
    Effect.gen(function* () {
      const { id, first } = yield* added;
      const made = yield* boxOn(id);
      yield* arrived(made.id, "hot");
      const provider = yield* (yield* EnvironmentProviders).get(id);
      const seen = Effect.map(provider.list, (all) => all.find(({ label }) => label === made.id));
      const stateOf = Effect.map(seen, (one) => one?.state);
      const [box] = yield* provider.list;
      const said = { stdout: "", stderr: "" };
      const on = (stream: keyof typeof said) => (bytes: Uint8Array) => {
        said[stream] += new TextDecoder().decode(bytes);
      };
      const program = yield* provider.open(box?.ref ?? "", ["sh", "-c", "cat; echo why >&2; exit 3"], {
        stdout: on("stdout"),
        stderr: on("stderr"),
      });
      yield* program.write(new TextEncoder().encode("tides"));
      yield* program.closeInput;
      expect(yield* program.exited).toBe(3);
      expect(said).toEqual({ stdout: "tides", stderr: "why\n" });
      expect(yield* stateOf).toBe("hot");
      yield* (yield* Machines).update(made.id, { wanted: "cold" });
      yield* arrived(made.id, "cold");
      expect(yield* seen).toMatchObject({ state: "cold", takes: ASLEEP_BYTES });
      yield* first.gone;
    }),
  );

  it.effect("asks nothing of a server that is turned off, and has it back with all that ran there", () =>
    Effect.gen(function* () {
      const { id, first, program } = yield* added;
      const made = yield* boxOn(id);
      yield* arrived(made.id, "hot");
      const agent = yield* agentHere();
      yield* agent.run(made, "echo here > ~/work/file");
      const awakeThere = Effect.map(statusOf(id), (status) =>
        status?.facts.some(({ name }) => name === "Environments awake"),
      );
      expect(yield* awakeThere).toBe(true);

      const { set } = yield* TurnedOff;
      yield* set({ page: PLUGIN, row: id }, true);
      yield* machine(made.id).pipe(waitUntil("its machine to be away", (one) => one?.isOff === true));
      expect(yield* awakeThere).toBe(false);
      expect(yield* agent.run(made, "cat ~/work/file")).toMatchObject({
        text: expect.stringContaining("is turned off in Settings"),
      });
      // Its key is as good as before.
      yield* first.gone;
      const again = yield* program.stay();
      expect(yield* again.word).toBe("welcome");
      yield* isHere(id);
      expect(yield* machine(made.id)).toMatchObject({ isOff: true, state: "hot", wanted: "hot" });

      yield* set({ page: PLUGIN, row: id }, false);
      yield* machine(made.id).pipe(waitUntil("its machine to be back", (one) => one?.isAway === false));
      expect(yield* agent.run(made, "cat ~/work/file")).toMatchObject({ text: "here" });
      yield* again.gone;
    }),
  );

  it.effect("forgets that a server was turned off as it is removed", () =>
    Effect.gen(function* () {
      const { id } = yield* added;
      const { set, has } = yield* TurnedOff;
      yield* set({ page: PLUGIN, row: id }, true);
      yield* (yield* Servers).remove(id);
      expect(yield* has({ page: PLUGIN, row: id })).toBe(false);
    }),
  );

  it.effect("says what is wrong with an image", () =>
    Effect.gen(function* () {
      const { id, first } = yield* added;
      const made = yield* boxOn(id, { image: MISSING_IMAGE });
      expect(yield* arrived(made.id, "hot")).toMatchObject({
        problem: expect.stringContaining(`There is no image ${MISSING_IMAGE}`),
      });
      yield* first.gone;
    }),
  );

  it.effect("reaches ports there, with much at once", () =>
    Effect.gen(function* () {
      const { id, first } = yield* added;
      const made = yield* boxOn(id);
      yield* arrived(made.id, "hot");
      const port = yield* echoes;
      const came = yield* Effect.forEach([10, 3_000_000, 50_000, 50_000], (size) => throughPort(made, port, size), {
        concurrency: "unbounded",
      });
      expect(came).toEqual([true, true, true, true]);
      expect(yield* Effect.flip(throughPort(made, 1, 1))).toMatchObject({ _tag: "PortClosed", port: 1 });
      expect(yield* throughPort(made, port, 50_000, "127.0.0.1")).toBe(true);
      expect(yield* Effect.flip(throughPort(made, 1, 1, "127.0.0.1"))).toMatchObject({ _tag: "HostClosed" });
      yield* first.gone;
    }).pipe(Effect.scoped),
  );

  it.effect("takes nothing for lost while a server is away, and has it back", () =>
    Effect.gen(function* () {
      const { id, first, program } = yield* added;
      const made = yield* boxOn(id);
      yield* arrived(made.id, "hot");
      yield* first.gone;
      expect(yield* serverOf(id)).toMatchObject({ state: "Away" });
      const refused = { reason: "Unavailable", detail: AWAY };
      expect(yield* Effect.flip((yield* EnvironmentProviders).get(id))).toMatchObject(refused);
      expect(yield* Effect.flip(using(made, Effect.void))).toMatchObject({
        reason: { _tag: "Unreachable" },
        detail: AWAY,
      });
      yield* (yield* Machines).look;
      expect(yield* machine(made.id)).toMatchObject({ isAway: true, whyAway: AWAY });
      expect(yield* machine(made.id)).toMatchObject({ state: "hot" });
      const again = yield* program.stay();
      expect(yield* again.word).toBe("welcome");
      expect(yield* isHere(id)).toMatchObject({ name: "kvm" });
      yield* arrived(made.id, "hot");
      yield* again.gone;
    }),
  );

  it.effect("says how a server does, with what is awake there", () =>
    Effect.gen(function* () {
      const { id, first } = yield* added;
      const [one, other] = [yield* boxOn(id), yield* boxOn(id)];
      yield* arrived(one.id, "hot");
      yield* arrived(other.id, "hot");
      yield* (yield* Machines).update(one.id, { wanted: "cold" });
      yield* arrived(one.id, "cold");
      const well = yield* statusOf(id);
      expect(well?.state).toEqual({ _tag: "Well" });
      expect(well?.facts).toEqual([
        { name: "Server", value: { _tag: "Text", text: "Answers", since: expect.any(Number) } },
        { name: "Environments awake", value: { _tag: "Text", text: "1 of 2", since: null } },
        { name: "Loft Microsandbox", value: { _tag: "Text", text: "1.0.0", since: null } },
      ]);
      yield* first.gone;
      const away = yield* statusOf(id);
      expect(away?.state).toMatchObject({ _tag: "Broken", says: "Not responding", why: AWAY, needsPerson: false });
      expect(away?.facts.map(({ name }) => name)).toEqual(["Last trouble", "Loft Microsandbox"]);
    }),
  );

  it.effect("says why a server doesn't know its sandboxes, and takes none for gone by that", () =>
    Effect.gen(function* () {
      const { id, first, program } = yield* added;
      const made = yield* boxOn(id);
      yield* arrived(made.id, "hot");
      yield* first.gone;
      const lost = "The folder /tank/sandboxes isn't there";
      const without = yield* program.stay({ lost });
      yield* without.word;
      yield* isHere(id);
      expect((yield* statusOf(id))?.state).toMatchObject({ says: "Needs attention", why: lost });
      yield* (yield* Machines).look;
      expect(yield* machine(made.id)).toMatchObject({ state: "hot" });
      yield* without.gone;
    }),
  );

  it.effect("says of a program that does not fit what to do, and loses nothing until it fits again", () =>
    Effect.gen(function* () {
      const { id, first, program } = yield* added;
      const made = yield* boxOn(id);
      yield* arrived(made.id, "hot");
      yield* first.gone;
      expect(yield* (yield* program.stay({ protocol: 99 })).word).toBe("refuse");
      expect(yield* serverOf(id)).toMatchObject({ state: "Unfit" });
      expect((yield* statusOf(id))?.state).toMatchObject({ says: "Run the command again", needsPerson: true });
      yield* (yield* Machines).look;
      expect(yield* machine(made.id)).toMatchObject({ state: "hot" });
      // Whoever this Loft does not know makes no server, whatever they speak.
      const before = (yield* (yield* Servers).list).length;
      const stranger = yield* programHere;
      expect(yield* (yield* stranger.stay({ protocol: 99 })).word).toBe("refuse");
      expect(yield* (yield* Servers).list).toHaveLength(before);
      const again = yield* program.stay({ invitation: yield* wordOf });
      expect(yield* again.word).toBe("welcome");
      yield* isHere(id);
      yield* arrived(made.id, "hot");
      yield* again.gone;
    }),
  );

  it.effect("says of a server without msb that it comes, or which address does not give it to this Loft", () =>
    Effect.gen(function* () {
      const { id, first, program } = yield* added;
      yield* first.gone;
      yield* releasesFrom("http://nowhere.test");
      const without = yield* program.stay({ hasRuntime: false });
      yield* without.word;
      yield* isHere(id);
      expect((yield* statusOf(id))?.state).toEqual({ _tag: "Busy", says: `Gets microsandbox ${RUNTIME.version}` });
      expect(yield* Effect.flip((yield* Runtimes).file(fileOf(RUNTIME, "linux-x86_64")))).toMatchObject({
        _tag: "SetupFailed",
      });
      expect((yield* statusOf(id))?.state).toMatchObject({
        says: "Can't run sandboxes",
        why: expect.stringContaining(`http://nowhere.test/${inRelease(RUNTIME, "linux-x86_64")} can't be reached`),
      });
      yield* without.gone;
      const again = yield* program.stay();
      yield* again.word;
      yield* isHere(id);
      expect((yield* statusOf(id))?.state).toEqual({ _tag: "Well" });
      yield* again.gone;
      yield* releasesFrom(undefined);
    }),
  );

  it.effect("goes on by the second connection of a server while this Loft is updated", () =>
    Effect.gen(function* () {
      const { id, first, program } = yield* added;
      yield* first.end;
      expect(yield* first.word).toBe("another");
      // It is asked for another key only once it has the place of the first one.
      const second = yield* program.stay({ wantsNewKey: true });
      expect([yield* second.word, yield* second.word]).toEqual(["welcome", "keyTaken"]);
      yield* first.gone;
      expect(yield* serverOf(id)).toMatchObject({ state: "Here" });
      expect(yield* (yield* (yield* EnvironmentProviders).get(id)).list).toEqual([]);
      yield* second.gone;
      expect(yield* serverOf(id)).toMatchObject({ state: "Away" });
    }),
  );

  it.effect("has a program take a newer one, and says why where that did not go", () =>
    Effect.gen(function* () {
      const { id, first, program } = yield* added;
      const { updating } = yield* Servers;
      // One from before there was this.
      expect(yield* updating(id)).toBeUndefined();
      yield* first.gone;
      expect(yield* updating(id)).toBeUndefined();

      const steps: Array<string> = [];
      const update = Effect.gen(function* () {
        const start = yield* Effect.fromNullishOr(yield* updating(id));
        return yield* start((step) => Effect.sync(() => void steps.push(step)));
      });
      const strict = yield* program.stay({ refuses: "It isn't signed" });
      yield* strict.word;
      yield* isHere(id);
      expect(yield* Effect.flip(update)).toMatchObject({ detail: "It isn't signed" });
      yield* strict.gone;

      const willing = yield* program.stay({ refuses: null });
      yield* willing.word;
      yield* isHere(id);
      const failing = yield* Effect.forkChild(Effect.flip(update));
      expect(yield* willing.word).toBe("update loft-microsandbox-x86_64");
      yield* willing.gone;
      const back = yield* program.stay({ refuses: null, notUpdated: "2.0.0 didn't start, so 1.0.0 is back" });
      yield* back.word;
      expect(yield* Fiber.join(failing)).toMatchObject({ detail: "2.0.0 didn't start, so 1.0.0 is back" });

      steps.length = 0;
      const going = yield* Effect.forkChild(update);
      expect(yield* back.word).toBe("update loft-microsandbox-x86_64");
      yield* back.gone;
      const newer = yield* program.stay({ version: "2.0.0" });
      yield* newer.word;
      yield* Fiber.join(going);
      expect(steps).toEqual(["Downloading", "Starting the new version"]);
      expect(yield* serverOf(id)).toMatchObject({ state: "Here", version: "2.0.0" });
      yield* newer.gone;
    }),
  );

  it.effect("removes a server once nothing is left there, and has its program leave", () =>
    Effect.gen(function* () {
      const { id, first, program } = yield* added;
      const made = yield* boxOn(id);
      yield* arrived(made.id, "hot");
      const { remove } = yield* Servers;
      expect(yield* Effect.flip(remove(id))).toMatchObject({ reason: { _tag: "InUse" } });
      yield* (yield* Machines).remove(made.id);
      yield* arrived(made.id, "deleted");
      yield* remove(id);
      expect(yield* first.word).toBe("leave");
      expect(yield* serverOf(id)).toBeUndefined();
      const all = yield* (yield* EnvironmentProviders).all;
      expect(all.map((one) => one.id)).not.toContain(id);
      yield* first.gone;
      expect(yield* (yield* program.stay()).word).toBe("refuse");
    }),
  );

  it.effect("removes a server whose program does not go, and hangs up on it, on whichever server that was", () =>
    Effect.gen(function* () {
      const { id, first, program } = yield* added;
      yield* first.gone;
      const stubborn = yield* program.stay({ stays: true });
      expect(yield* stubborn.word).toBe("welcome");
      yield* (yield* Servers).remove(id);
      expect(yield* serverOf(id)).toBeUndefined();
      expect(yield* stubborn.word).toBe("leave");
      yield* stubborn.over;
      expect(yield* (yield* program.stay({ stays: true })).word).toBe("refuse");

      const { id: other, first: there } = yield* added;
      // As if another server on the same database was asked for it.
      const rows = yield* programsKept;
      for (const [key] of [...rows].filter(([, { id: own }]) => other === `microsandbox:${own}`)) {
        rows.delete(key);
      }
      expect(yield* there.word).toBe("leave");
      yield* there.over;
    }),
  );

  it.effect("can delete what a server had that never came back, and then the server", () =>
    Effect.gen(function* () {
      const { id, first, program } = yield* added;
      const made = yield* boxOn(id);
      yield* arrived(made.id, "hot");
      yield* first.gone;
      expect(yield* Effect.flip(boxOn(id))).toMatchObject({ reason: { _tag: "Unavailable" }, detail: AWAY });
      yield* (yield* Machines).remove(made.id);
      yield* arrived(made.id, "deleted");
      yield* (yield* Servers).remove(id);
      expect(yield* serverOf(id)).toBeUndefined();
      expect(yield* (yield* program.stay()).word).toBe("refuse");
    }),
  );
});
