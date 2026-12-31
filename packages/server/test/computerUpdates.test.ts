// @module-tag database
import * as NodeServices from "@effect/platform-node/NodeServices";
import { waitUntil } from "@loft/domain/testing/waiting";
import { LINKS, updatableId } from "@loft/domain/Updatable";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { beforeAll, expect, it } from "@effect/vitest";

import { PROGRAMS } from "../src/environments/ProgramFiles.ts";
import { HERE, makeOwnComputer } from "./support/fakes/ownComputer.ts";
import { makeMachine, setUpAsking } from "./support/loft/apiServer.ts";
import { forFile } from "./support/forFile.ts";

const [OLD, NEW] = ["0.2.0-nightly.202612260000.aaaaaaa", "0.2.0-nightly.202612280000.bbbbbbb"];
const NAMES = Object.values(PROGRAMS.loft.files);
const UNSIGNED = PROGRAMS.loft.files["Windows x86_64"];
const signatureOf = (name: string) => `-----BEGIN SSH SIGNATURE-----\n${name}\n-----END SSH SIGNATURE-----\n`;

/** What CI leaves for a Loft to give out. Nobody has signed the one for Windows, on which this does not run. */
const linkDir = await forFile(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* fs.makeTempDirectory();
    yield* fs.writeFileString(`${folder}/loft-cli.version`, `${NEW}\n`);
    for (const name of NAMES) {
      yield* fs.writeFileString(`${folder}/${name}`, `the program ${name}`);
      yield* name === UNSIGNED ? Effect.void : fs.writeFileString(`${folder}/${name}.sig`, signatureOf(name));
    }
    return folder;
  }).pipe(Effect.provide(NodeServices.layer)),
);
const machine = await forFile(makeMachine);
const server = await forFile(machine.start({ LOFT_LINK_DIR: linkDir }));
beforeAll(() => Effect.addFinalizer(() => Effect.andThen(server.stop, machine.dispose)));
const { ask, exitOf } = await forFile(setUpAsking(server));

type Runs = NonNullable<Parameters<Effect.Success<ReturnType<typeof makeOwnComputer>>["call"]>[0]>["runs"];

const entry = Effect.fnUntraced(function* (id: string) {
  return (yield* ask("computers.list")).find((one: { readonly environmentId: string }) => one.environmentId === id);
});
const updateOf = (id: string) => Effect.map(entry(id), (one) => one?.update);
/** Called, allowed and let in. The first call is over, as that of a computer that goes away. */
const allowed = Effect.fnUntraced(function* (name: string, runs: Runs) {
  const computer = yield* makeOwnComputer(server.host, name);
  const id = yield* Effect.scoped(
    Effect.gen(function* () {
      const { word } = yield* ask("computers.invite", { isBrought: false });
      const call = yield* computer.call({ invitation: word, ...(runs === undefined ? {} : { runs }) });
      yield* call.word("welcome");
      return (yield* ask("computers.invitation")).environmentId;
    }),
  );
  yield* entry(id).pipe(waitUntil("it to be away", (one) => one?.state === "Away"));
  return { id, call: (now: Runs = runs) => computer.call(now === undefined ? {} : { runs: now }) };
});
/** As it is for the system that this runs on. */
const [, own = ""] =
  Object.entries(PROGRAMS.loft.files).find(
    ([system]) =>
      system ===
      (HERE.system === "macos" ? `Darwin ${HERE.arch === "aarch64" ? "arm64" : "x86_64"}` : `Linux ${HERE.arch}`),
  ) ?? [];

const get = (name: string) => server.request(`GET /link/files/${name}`);

it.live("gives out which version it has, the hash of each file and its signature", () =>
  Effect.gen(function* () {
    const about = JSON.parse((yield* get("loft-cli.json")).text);
    expect(about).toEqual({
      version: NEW,
      files: Object.fromEntries(NAMES.map((name) => [name, expect.stringMatching(/^[\da-f]{64}$/)])),
    });
    const signed = PROGRAMS.loft.files["Darwin arm64"];
    expect((yield* get(`${signed}.sig`)).text).toBe(signatureOf(signed));
    expect((yield* get(`${UNSIGNED}.sig`)).status).toBe(404);
    expect((yield* get("loft-cli.version.sig")).status).toBe(404);
  }),
);

it.live("says which computers have an older program, and how each gets the newer one", () =>
  Effect.gen(function* () {
    const older = { version: NEW, isAsked: false, problem: null };
    const of = Effect.fnUntraced(function* (name: string, runs: Runs) {
      return yield* updateOf((yield* allowed(name, runs)).id);
    });
    expect(yield* of("newest", { version: NEW, updates: true })).toBeNull();
    expect(yield* of("newer", { version: "0.3.0", updates: true })).toBeNull();
    expect(yield* of("older", { version: OLD, updates: true })).toEqual({
      ...older,
      by: "Loft",
    });
    expect(yield* of("by hand", { version: OLD, updates: false })).toEqual({ ...older, by: "Command" });
    expect(yield* of("oldest", { version: OLD })).toEqual({ ...older, by: "Connecting" });
    const { id } = yield* allowed("refused", { version: OLD });
    expect((yield* exitOf("updates.start", updating(id))).cause[0].error).toMatchObject({
      _tag: "Rejected",
    });
  }),
);

/** As somebody presses it in the list of updates, or in the row of the computer. */
const updating = (id: string) => ({ id: updatableId(LINKS, id), isNow: false });

it.live("sends a computer that is away the newer program once it is back, and says how it went", () =>
  Effect.gen(function* () {
    const old = { version: OLD, updates: true };
    const { id, call } = yield* allowed("sleepy", old);
    yield* ask("updates.start", updating(id));
    // It answers once that has begun.
    yield* updateOf(id).pipe(waitUntil("it to be asked for", (update) => update?.isAsked === true));
    const { things } = yield* ask("updates.list");
    expect(things).toContainEqual(
      expect.objectContaining({
        id: updating(id).id,
        name: "Loft Link",
        version: OLD,
        newer: NEW,
        way: { _tag: "Press" },
        doing: expect.objectContaining({ _tag: "Later" }),
      }),
    );

    yield* Effect.scoped(
      Effect.gen(function* () {
        const back = yield* call();
        const word = yield* back.word("update");
        expect(word).toMatchObject({ signature: signatureOf(own) });
        yield* back.say({ type: "need", sha256: word["sha256"] });
        expect(new TextDecoder().decode(yield* back.file)).toBe(`the program ${own}`);
        yield* back.say({ type: "notUpdated", reason: "It is not signed\nwith a key of Loft" });
        const failed = yield* updateOf(id).pipe(waitUntil("the problem", (update) => update?.problem !== null));
        expect(failed).toMatchObject({ isAsked: false, problem: "It is not signed with a key of Loft" });
      }),
    );

    // Asked for while it is there, and it comes back by the program from before.
    yield* Effect.scoped(
      Effect.gen(function* () {
        const there = yield* call();
        yield* there.word("welcome");
        yield* ask("updates.start", updating(id));
        yield* there.word("update");
      }),
    );
    yield* Effect.scoped(
      Effect.gen(function* () {
        const again = yield* call({ ...old, notUpdated: "It didn't start" });
        yield* again.word("running");
        expect(yield* updateOf(id)).toMatchObject({ isAsked: false, problem: "It didn't start" });
        expect(again.heard()).not.toContain("update");
      }),
    );

    yield* ask("updates.start", updating(id));
    const updated = yield* call({ version: NEW, updates: true });
    yield* updated.word("running");
    expect(yield* entry(id)).toMatchObject({ version: NEW, update: null });
    expect(updated.heard()).not.toContain("update");
  }).pipe(Effect.scoped),
);
