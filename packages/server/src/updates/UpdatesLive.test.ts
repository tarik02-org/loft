import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { CredentialRef } from "@loft/domain/Credential";
import { downloadsOf, edgeNotes } from "@loft/domain/ReleaseFiles";
import { NAMESPACES } from "@loft/domain/Signed";
import { ThreadId } from "@loft/domain/Thread";
import type { UpdateSettings } from "@loft/domain/Update";
import type { UpdateState } from "@loft/domain/UpdateState";
import { waitUntil } from "@loft/domain/testing/waiting";
import { SetupFailed } from "@loft/plugin/server/Setup";
import * as SshSignature from "@loft/utils/SshSignature";
import { serveHere } from "@loft/utils/testing/serveHere";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as Digest from "effect/crypto/Digest";
import * as Zip from "effect/encoding/Zip";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as TestClock from "effect/testing/TestClock";
import { expect, layer } from "@effect/vitest";

import { Catalog } from "../catalog/Catalog.ts";
import { Changes } from "../changes/Changes.ts";
import { SupportPrograms } from "../environments/SupportPrograms.ts";
import { Credentials } from "../credentials/Credentials.ts";
import { CredentialUses } from "../credentials/CredentialUses.ts";
import { DataDirectory } from "../site/DataDirectory.ts";
import { Stopping, StoppingLive } from "../site/Stopping.ts";
import { DeveloperMode } from "./DeveloperMode.ts";
import { OwnBuilds } from "./OwnBuilds.ts";
import { Successor } from "./Successor.ts";
import { makeSuccessor } from "./SuccessorLive.ts";
import { makeUpdates } from "./UpdatesLive.ts";

const API = "https://api.github.com/repos/tarik02-org/loft/releases";
const NIGHTLY = `${API}?per_page=100`;
const TAG = "v0.1.0-nightly.20261226.1234567";
const download = `https://github.com/tarik02-org/loft/releases/download/${TAG}`;
const REF = CredentialRef.make("loft/github");
const at = (hour: number) => DateTime.makeUnsafe(`2026-12-26T${hour}:00:00Z`);

/** What an Edge build of that day is called. */
const edgeOf = (commit: string) => `0.1.0-edge.20261226.${commit}`;

const archiveOf = (files: Readonly<Record<string, string>>) =>
  Stream.fromIterable(Object.entries(files)).pipe(
    Stream.map(([path, text]) => Zip.file(path, text)),
    Stream.pipeThroughChannel(Zip.encode()),
    Stream.mkUint8Array,
  );

/** What `makeUpdates` works with, but for the world outside. */
const inside = (dataDir: string, settings: () => UpdateSettings) =>
  Layer.mergeAll(
    Layer.succeed(DataDirectory, { path: dataDir }),
    Layer.mock(Changes, { server: "this one", topics: Stream.never }),
    Layer.mock(Catalog, { settings: Effect.sync(() => ({ updates: settings() })) }),
    Layer.mock(CredentialUses, { record: () => Effect.void }),
    Layer.mock(Credentials, {
      current: () => Effect.succeed({ _tag: "Secret", value: Redacted.make("a-token") }),
    }),
  );
/** Notes what the launcher is told to start. */
const successorOf = (
  started: Array<string>,
  build: UpdateState["build"] = null,
  isSigned = false,
  isClustered = false,
) =>
  Layer.mergeAll(
    // It is on in all of these: that changes nothing for what comes by itself.
    Layer.mock(DeveloperMode, { isOn: Effect.succeed(true) }),
    Layer.effect(
      Successor,
      makeSuccessor({ isLaunched: true, isClustered, own: { ...OWN, isSigned } }, (version) =>
        Effect.sync(() => void started.push(version)),
      ),
    ),
    Layer.mock(OwnBuilds, { whyNot: () => undefined, running: Effect.succeed(build) }),
  );
const OWN = {
  branch: null,
  commit: "c0ffee1",
  migrations: [],
  version: "0.1.0-nightly.20261226.c0ffee1",
  built: at(10),
};

/** How a file is sent. */
const atOnce = (file: Uint8Array): ReadableStream<Uint8Array> => Stream.toReadableStream(Stream.make(file));

/** A Loft of ten o'clock with a folder of its own, and the world outside, where nothing is yet. */
const machineWith = Effect.fnUntraced(function* (
  build: UpdateState["build"],
  runs: string,
  signedBy?: ReadonlyArray<string>,
  canHardRestart = false,
  isClustered = false,
) {
  const fs = yield* FileSystem.FileSystem;
  const digest = yield* Digest.Digest;
  const dataDir = yield* fs.makeTempDirectoryScoped();
  const there = new Map<string, Uint8Array | object>();
  const asked: Array<string> = [];
  const started: Array<string> = [];
  let comes = atOnce;
  let settings: UpdateSettings = { from: { _tag: "Nightly" } };
  const stopping = yield* Effect.provide(Stopping, StoppingLive);

  const http = HttpClient.make((request, url) =>
    Effect.sync(() => {
      const { authorization, "if-none-match": known } = request.headers;
      asked.push([url.href, authorization, known].filter((one) => one !== undefined).join(" "));
      const answer = there.get(url.href);
      const etag = answer === undefined ? "" : String([...there.keys()].indexOf(url.href)) + JSON.stringify(answer);
      return HttpClientResponse.fromWeb(
        request,
        answer === undefined
          ? new Response(null, { status: 404 })
          : answer instanceof Response
            ? answer.clone()
            : answer instanceof Uint8Array
              ? new Response(comes(answer), { headers: { "content-length": String(answer.length) } })
              : known === etag
                ? new Response(null, { status: 304 })
                : Response.json(answer, { headers: { etag } }),
      );
    }),
  );
  const messages: Array<unknown> = [];
  const prepared: Array<string> = [];
  let trouble: string | undefined;
  const support = Layer.mock(SupportPrograms, {
    prepare: (bundle) =>
      Effect.suspend(() => {
        if (trouble !== undefined) {
          return Effect.fail(new SetupFailed({ detail: trouble }));
        }
        prepared.push(bundle);
        return Effect.void;
      }),
  });
  const updates = yield* makeUpdates(signedBy, (message) => Effect.sync(() => void messages.push(message))).pipe(
    Effect.provide(successorOf(started, build, signedBy !== undefined, isClustered)),
    Effect.provide([Layer.succeed(HttpClient.HttpClient, http), inside(dataDir, () => settings)]),
    Effect.provideService(Stopping, stopping),
    Effect.provide(support),
    Effect.provideService(
      ConfigProvider.ConfigProvider,
      ConfigProvider.fromUnknown({
        LOFT_VERSION: runs,
        LOFT_RESTARTABLE: "true",
        LOFT_HARD_RESTARTABLE: String(canHardRestart),
      }),
    ),
  );
  // It looks by itself as it starts.
  yield* updates.look;
  asked.length = 0;

  return {
    updates,
    messages,
    asked,
    started,
    there,
    stopping,
    /** What gets the programs for other systems. */
    support: {
      prepared,
      fail: (why: string) =>
        Effect.sync(() => {
          trouble = why;
        }),
      mend: Effect.sync(() => {
        trouble = undefined;
      }),
    },
    send: (how: typeof atOnce) => {
      comes = how;
    },
    set: (to: UpdateSettings) => {
      settings = to;
    },
    /** Has a nightly of that hour there. */
    release: Effect.fnUntraced(function* (version: string, hour: number, sum?: string) {
      const archive = yield* archiveOf({ "server/server.mjs": version, "bin/pi": "" });
      const file = `loft-update-${version}.zip`;
      const sha256 = sum ?? (yield* digest.digestHex(Digest.sha256, archive));
      there.set(`${API}/assets/1`, { version, built: DateTime.formatIso(at(hour)), file, sha256 });
      there.set(`${API}/assets/2`, archive);
      const names = ["SHA256SUMS", "bundle.json", file];
      const assets = names.map((name, id) => ({
        name,
        url: `${API}/assets/${id}`,
        browser_download_url: `${download}/${name}`,
      }));
      there.set(`${download}/bundle.json`, { version, built: DateTime.formatIso(at(hour)), file, sha256 });
      there.set(`${download}/${file}`, archive);
      const nightly = {
        id: version,
        tag_name: TAG,
        draft: false,
        prerelease: true,
        published_at: DateTime.formatIso(at(hour)),
        assets,
      };
      there.set(NIGHTLY, [nightly]);
      return nightly;
    }),
    /** The launcher writes that. */
    fail: (version: string, why: string) =>
      fs.writeFileString(`${dataDir}/versions/failed.json`, JSON.stringify({ version, why, log: "" })),
    files: Effect.map(fs.readDirectory(`${dataDir}/versions`), (all) => all.toSorted()),
    read: (name: string) => fs.readFileString(`${dataDir}/versions/${name}`),
  };
});

const machine = machineWith(null, OWN.version);

/** Somebody with a key, who signs what is said of the nightly that is there. */
const makeSigner = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const key = `${yield* fs.makeTempDirectoryScoped()}/key`;
  yield* spawner.string(ChildProcess.make("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "", "-f", key]));
  return {
    publicKey: (yield* fs.readFileString(`${key}.pub`)).trim(),
    signed: (about: Uint8Array) =>
      Effect.map(SshSignature.sign(about, { key, namespace: NAMESPACES.bundle }), ({ signature }) => signature),
    sign: Effect.fnUntraced(function* (there: Map<string, Uint8Array | object>, namespace: string = NAMESPACES.bundle) {
      const about = new TextEncoder().encode(JSON.stringify(there.get(`${API}/assets/1`)));
      const { signature } = yield* SshSignature.sign(about, { key, namespace });
      const url = `${API}/assets/signature`;
      there.set(url, new TextEncoder().encode(signature));
      const [nightly] = Object(there.get(NIGHTLY));
      const { assets } = nightly;
      const others = Array.from<{ readonly name: string }>(assets).filter(({ name }) => name !== "bundle.json.sig");
      there.set(`${download}/bundle.json.sig`, new TextEncoder().encode(signature));
      there.set(NIGHTLY, [
        {
          ...nightly,
          assets: [...others, { name: "bundle.json.sig", url, browser_download_url: `${download}/bundle.json.sig` }],
        },
      ]);
    }),
  };
});
const NOT_SIGNED = "The newest version isn't signed by Loft, so it wasn't installed";

layer(Layer.merge(NodeServices.layer, NodeCrypto.layer))("automatic updates of Loft", (it) => {
  it.effect("waits three days from publication, then takes an unchanged nightly", () =>
    Effect.gen(function* () {
      const publishedAt = DateTime.formatIso(at(12));
      yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.add(at(12), { days: 3 })) - 1);
      const { updates, started, set, release, there } = yield* machine;
      set({ mode: "itself", from: { _tag: "Nightly" } });
      const nightly = yield* release("two", 11);
      there.set(NIGHTLY, [{ ...nightly, published_at: publishedAt }]);

      yield* updates.check;
      expect(started).toEqual([]);
      expect(yield* updates.state).toMatchObject({ newer: "two", release: { publishedAt } });

      yield* TestClock.adjust(1);
      yield* updates.look;
      expect(started).toEqual(["two"]);
    }).pipe(Effect.scoped),
  );

  it.effect("takes a stable security release immediately unless Loft is set to manual", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DateTime.toEpochMillis(at(12)));
      const { updates, started, set, release, there } = yield* machine;
      const { assets, published_at } = yield* release("two", 11);
      there.set(`${API}/latest`, { assets, published_at, security: true });
      set({ mode: "itself", from: { _tag: "Stable" }, exceptions: { "loft/loft": "manual" } });

      yield* updates.look;
      expect(started).toEqual([]);
      expect((yield* updates.state).release).toEqual({ publishedAt: published_at, security: true });

      set({ mode: "itself", from: { _tag: "Stable" } });
      yield* updates.look;
      expect(started).toEqual(["two"]);
    }).pipe(Effect.scoped),
  );

  it.effect("waits from the build time of a direct bundle but lets a person install it now", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DateTime.toEpochMillis(at(12)));
      const { updates, started, set, release } = yield* machine;
      yield* release("two", 11);
      set({ mode: "itself", from: { _tag: "Address", url: download } });

      yield* updates.look;
      expect(started).toEqual([]);
      expect((yield* updates.state).release).toEqual({ publishedAt: DateTime.formatIso(at(11)) });

      yield* updates.update;
      expect(started).toEqual(["two"]);
    }).pipe(Effect.scoped),
  );
});

layer(Layer.merge(NodeServices.layer, NodeCrypto.layer), { excludeTestServices: true })((it) => {
  it.effect("refuses a hard restart with a launcher that offers only soft restarts", () =>
    Effect.gen(function* () {
      const { updates } = yield* machine;
      expect(yield* Effect.flip(updates.restart("this one", "hard"))).toMatchObject({
        reason: { _tag: "Unavailable" },
      });
    }).pipe(Effect.scoped),
  );

  it.effect("neither takes nor looks for another version as one of several servers, and does not restart itself", () =>
    Effect.gen(function* () {
      const { updates, started, messages, asked, set, release } = yield* machineWith(
        null,
        OWN.version,
        undefined,
        true,
        true,
      );
      yield* release("two", 11);
      set({ mode: "itself", from: { _tag: "Nightly" }, minimumReleaseAgeDays: 0 });
      yield* updates.look;
      yield* updates.update;
      for (const mode of ["soft", "hard"] as const) {
        expect(yield* Effect.flip(updates.restart("this one", mode))).toMatchObject({ _tag: "Rejected" });
      }
      expect({ started, messages, asked }).toEqual({ started: [], messages: [], asked: [] });
      const state = yield* updates.state;
      expect(state).toMatchObject({ canUpdate: false, canHardRestart: false, isClustered: true, newer: null });
      expect(state.restartableServer).toBeUndefined();
    }).pipe(Effect.scoped),
  );

  it.effect("asks for one hard restart even when a soft restart is stuck, never on a replacement", () =>
    Effect.gen(function* () {
      const { updates, messages } = yield* machineWith(null, OWN.version, undefined, true);
      expect((yield* updates.state).canHardRestart).toBe(true);
      yield* updates.restart("another", "hard");
      expect(messages).toEqual([]);
      yield* updates.restart("this one", "soft");
      yield* updates.restart("this one", "hard");
      yield* updates.restart("this one", "hard");
      expect(messages).toEqual([{ _tag: "HardRestart" }]);
    }).pipe(Effect.scoped),
  );

  it.effect("restarts only the server asked for, without checking for a release or downloading one", () =>
    Effect.gen(function* () {
      const { updates, started, asked, fail, there } = yield* machine;
      expect((yield* updates.state).restartableServer).toBe("this one");
      yield* updates.restart("another", "soft");
      expect(started).toEqual([]);
      yield* updates.restart("this one", "soft");
      yield* updates.restart("this one", "soft");
      expect(started).toEqual([OWN.version]);
      expect(asked).toEqual([]);
      expect((yield* updates.state).isUpdating).toBe(true);
      yield* fail(OWN.version, "It ended with code 1");
      expect(yield* updates.state).toMatchObject({
        isUpdating: false,
        problem: "Restart failed. It ended with code 1",
      });
      there.set(NIGHTLY, new Response(null, { status: 503 }));
      yield* updates.check;
      expect((yield* updates.state).problem).toBe("api.github.com answered 503");
    }).pipe(Effect.scoped),
  );

  it.effect("ignores previews, drafts, stable releases and earlier nightlies with higher hashes", () =>
    Effect.gen(function* () {
      const { updates, release, there, asked } = yield* machine;
      yield* release(TAG.slice(1), 11);
      const [latest] = Object(there.get(NIGHTLY));
      const other = { ...latest, assets: [], published_at: DateTime.formatIso(at(12)) };
      there.set(NIGHTLY, [
        { ...other, tag_name: "pr-12" },
        { ...other, tag_name: "nightly" },
        { ...other, tag_name: "v0.1.0-nightly.20261226.aaaaaaa", draft: true, published_at: null },
        { ...other, tag_name: "v0.1.0", prerelease: false },
        { ...other, tag_name: "v0.1.0-nightly.20261226.fffffff", published_at: DateTime.formatIso(at(10)) },
        {
          ...latest,
          body: `${downloadsOf("https://github.com/boats", TAG, { isSigned: true })}\n\n## New boats`,
          html_url: "https://github.com/boats",
        },
      ]);
      yield* updates.look;
      expect(yield* updates.state).toMatchObject({ newer: TAG.slice(1), problem: null });
      expect((yield* updates.state).notes).toEqual({ changes: "## New boats", page: "https://github.com/boats" });
      expect(asked).toEqual([NIGHTLY, `${download}/bundle.json`]);
    }).pipe(Effect.scoped),
  );

  it.effect("takes the Edge build that the prerelease names, and tells what has changed since its own commit", () =>
    Effect.gen(function* () {
      const digest = yield* Digest.Digest;
      const signer = yield* makeSigner;
      const { updates, set, there, started } = yield* machineWith(null, OWN.version, [signer.publicKey]);
      const files = "https://github.com/tarik02-org/loft/releases/download/edge";
      const names = new Set<string>();
      const add = Effect.fnUntraced(function* (commit: string, hour: number) {
        const version = edgeOf(commit);
        const archive = yield* archiveOf({ "server/server.mjs": version });
        const sha256 = yield* digest.digestHex(Digest.sha256, archive);
        const said = { version, built: DateTime.formatIso(at(hour)), file: `loft-update-${version}.zip`, sha256 };
        const about = new TextEncoder().encode(JSON.stringify(said));
        const all = {
          [said.file]: archive,
          [`bundle-${version}.json`]: about,
          [`bundle-${version}.json.sig`]: new TextEncoder().encode(yield* signer.signed(about)),
        };
        for (const [name, bytes] of Object.entries(all)) {
          names.add(name);
          there.set(`${files}/${name}`, bytes);
        }
      });
      const show = (commit: string, commits: ReadonlyArray<string>) =>
        there.set(`${API}/tags/edge`, {
          name: edgeOf(commit),
          // Of the first build there ever was.
          published_at: "2026-12-01T10:00:00Z",
          body: edgeNotes(
            "https://github.com/boats",
            commits.map((one) => ({ commit: one, title: `row ${one}` })),
          ),
          assets: [...names].map((name) => ({ name, url: `${API}/${name}`, browser_download_url: `${files}/${name}` })),
        });
      set({ mode: "tell", from: { _tag: "Edge" } });

      yield* add(OWN.commit, 10);
      show(OWN.commit, [OWN.commit]);
      yield* updates.check;
      // The nightly that runs is of the same commit.
      expect(yield* updates.state).toMatchObject({ newer: null, problem: null });

      yield* add("bbbbbbb", 11);
      yield* add("ddddddd", 12);
      // The files of a third one are there already, and it isn't shown yet.
      show("bbbbbbb", ["bbbbbbb", "fffffff", OWN.commit, "aaaaaaa"]);
      yield* updates.check;
      const state = yield* updates.state;
      expect(state).toMatchObject({
        newer: edgeOf("bbbbbbb"),
        problem: null,
        release: { publishedAt: DateTime.formatIso(at(11)) },
      });
      expect(state.notes?.changes.trim()).toBe("- bbbbbbb row bbbbbbb\n- fffffff row fffffff");

      yield* updates.update;
      expect(started).toEqual([edgeOf("bbbbbbb")]);
    }).pipe(Effect.scoped),
  );

  it.effect("tells of a newer version, and takes it once a person says so", () =>
    Effect.gen(function* () {
      const { updates, asked, started, set, release, files, read } = yield* machine;
      set({ from: { _tag: "Nightly" }, credential: REF });
      yield* release("0.1.0-nightly.20261226.1234567", 11);
      yield* updates.look;
      expect(asked).toEqual([`${NIGHTLY} Bearer a-token`, `${API}/assets/1 Bearer a-token`]);
      expect(yield* updates.state).toMatchObject({
        newer: "0.1.0-nightly.20261226.1234567",
        isUpdating: false,
        problem: null,
      });
      expect(started).toEqual([]);

      yield* updates.update;
      // What has not changed is not asked for again.
      expect(asked).toHaveLength(4);
      expect(asked[2]).toMatch(/^\S+100 Bearer a-token \S/);
      expect(asked[3]).toBe(`${API}/assets/2 Bearer a-token`);
      expect(started).toEqual(["0.1.0-nightly.20261226.1234567"]);
      expect(yield* files).toEqual(started);
      expect(yield* read(`${started[0]}/server/server.mjs`)).toBe(started[0]);
      expect(yield* updates.state).toMatchObject({ isUpdating: true });
    }).pipe(Effect.scoped),
  );

  it.effect("doesn't start a version before its programs for other systems are here", () =>
    Effect.gen(function* () {
      const { updates, started, release, there, support, files } = yield* machine;
      yield* release("0.1.0-nightly.20261226.1234567", 11);
      yield* support.fail("GitHub can't be reached.");
      expect(yield* Effect.flip(updates.update)).toMatchObject({
        detail: "Downloading failed. GitHub can't be reached.",
      });
      expect(started).toEqual([]);
      expect(yield* updates.state).toMatchObject({
        isUpdating: false,
        problem: "Downloading failed. GitHub can't be reached.",
      });

      // One that never ran doesn't stay beside the next.
      yield* release("0.1.0-nightly.20261226.2345678", 12);
      yield* Effect.flip(updates.update);
      expect(yield* files).toEqual(["0.1.0-nightly.20261226.2345678"]);

      // The bundle itself is here by now.
      there.delete(`${download}/loft-update-0.1.0-nightly.20261226.2345678.zip`);
      yield* support.mend;
      yield* updates.update;
      expect(support.prepared).toEqual([expect.stringMatching(/versions\/0\.1\.0-nightly\.20261226\.2345678$/)]);
      expect(started).toEqual(["0.1.0-nightly.20261226.2345678"]);
    }).pipe(Effect.scoped),
  );

  it.effect("shows update progress and lets a hard restart through mid-download", () =>
    Effect.gen(function* () {
      const { updates, set, release, send, stopping, messages } = yield* machineWith(
        null,
        OWN.version,
        undefined,
        true,
      );
      set({ from: { _tag: "Nightly" } });
      yield* release("two", 11);
      const rest = yield* Deferred.make<void>();
      send((file) => {
        const half = Math.ceil(file.length / 2);
        return Stream.toReadableStream(
          Stream.concat(
            Stream.make(file.slice(0, half)),
            Stream.fromEffect(Effect.as(Deferred.await(rest), file.slice(half))),
          ),
        );
      });
      expect(yield* updates.step).toBeUndefined();
      const update = yield* Effect.forkScoped(updates.update);
      const seen = yield* updates.step.pipe(waitUntil("a part of it", (step) => typeof step?.part === "number"));
      expect(seen).toEqual({ step: "Downloading", part: expect.closeTo(0.5, 1) });
      yield* updates.restart("this one", "hard");
      expect(messages).toEqual([{ _tag: "HardRestart" }]);
      yield* Deferred.succeed(rest, undefined);
      yield* Fiber.join(update);
      expect(yield* updates.step).toEqual({ step: "Starting the new version", part: null });
      yield* stopping.giveOver;
      expect(yield* updates.step).toEqual({ step: "Waiting for agents to finish a step", part: null });
    }).pipe(Effect.scoped),
  );

  it.effect("takes a newer version by itself, and not again one that did not get well", () =>
    Effect.gen(function* () {
      const { updates, started, set, release, fail } = yield* machine;
      set({ mode: "itself", minimumReleaseAgeDays: 0, from: { _tag: "Nightly" } });
      yield* release("older", 9 + 1);
      yield* updates.look;
      expect(yield* updates.state).toMatchObject({ newer: null });
      yield* release("two", 11);
      yield* updates.look;
      yield* updates.look;
      expect(started).toEqual(["two"]);

      yield* fail("two", "It ended with code 1");
      yield* updates.look;
      expect(started).toEqual(["two"]);
      expect(yield* updates.state).toMatchObject({
        newer: "two",
        isUpdating: false,
        problem: "Starting the new version failed. It ended with code 1",
      });
      // A person may, as whatever was in its way may be gone.
      yield* updates.update;
      expect(started).toEqual(["two", "two"]);
      expect(yield* updates.state).toMatchObject({ isUpdating: true, problem: null });
      yield* release("three", 12);
      yield* updates.look;
      expect(started).toEqual(["two", "two", "three"]);
    }).pipe(Effect.scoped),
  );

  it.effect("takes nothing by itself over a build of an agent, and looks where the published version is from", () =>
    Effect.gen(function* () {
      const build = {
        isApp: false,
        branch: "lights",
        commit: "c0ffee1",
        threadId: ThreadId.make("one"),
        what: "Lights",
      };
      const published = "0.1.0-nightly.20261226.c0ffee1";
      const { updates, started, set, release } = yield* machineWith(
        { ...build, published, isOverSigned: false },
        "dev+lights.c0ffee1",
      );
      set({ mode: "itself", minimumReleaseAgeDays: 0 });
      yield* release("two", 11);
      yield* updates.look;
      expect(started).toEqual([]);
      expect(yield* updates.state).toMatchObject({ newer: "two", isUpdating: false, build: { published } });
      yield* updates.update;
      expect(started).toEqual(["two"]);
    }).pipe(Effect.scoped),
  );

  it.effect("goes over from a signed version to none but one that a key of loft has signed", () =>
    Effect.gen(function* () {
      const [first, second, stranger] = [yield* makeSigner, yield* makeSigner, yield* makeSigner];
      const keys = [first.publicKey, second.publicKey];
      const { updates, started, set, release, there, asked } = yield* machineWith(null, OWN.version, keys);
      const isRefused = Effect.gen(function* () {
        yield* updates.look;
        expect(yield* updates.state).toMatchObject({ newer: null, problem: NOT_SIGNED });
        yield* updates.update;
        expect(started).toEqual([]);
      });
      set({ mode: "itself", minimumReleaseAgeDays: 0, from: { _tag: "Nightly" } });
      yield* release("two", 11);
      yield* isRefused;
      yield* stranger.sign(there);
      yield* isRefused;
      yield* first.sign(there, NAMESPACES.plugin);
      yield* isRefused;
      yield* first.sign(there);
      there.set(`${download}/bundle.json.sig`, new Response(null, { status: 404 }));
      yield* isRefused;
      there.set(`${download}/bundle.json.sig`, new Response(null, { status: 503 }));
      yield* updates.look;
      expect(yield* updates.state).toMatchObject({ newer: null, problem: "api.github.com answered 503" });
      yield* first.sign(there);
      const said = there.get(`${download}/bundle.json`);
      there.set(`${download}/bundle.json`, Object.assign({}, said, { file: "another.zip" }));
      yield* isRefused;
      // Nor is any of it fetched.
      expect(asked).toContain(`${download}/bundle.json.sig`);
      expect(asked).not.toContain(`${download}/loft-update-two.zip`);

      there.set(`${download}/bundle.json`, Object(said));
      yield* second.sign(there);
      yield* updates.look;
      expect(started).toEqual(["two"]);
      expect(yield* updates.state).toMatchObject({ newer: "two", problem: null });
    }).pipe(Effect.scoped),
  );

  it.effect("takes no older version for a newer one, however well it is signed", () =>
    Effect.gen(function* () {
      const { publicKey, sign } = yield* makeSigner;
      const { updates, started, set, release, there } = yield* machineWith(null, OWN.version, [publicKey]);
      set({ mode: "itself", minimumReleaseAgeDays: 0, from: { _tag: "Nightly" } });
      yield* release("older", 10);
      yield* sign(there);
      yield* updates.look;
      expect(started).toEqual([]);
      expect(yield* updates.state).toMatchObject({ newer: null, problem: null });
    }).pipe(Effect.scoped),
  );

  it.effect("asks for a signature too where a build of an agent is over a signed version", () =>
    Effect.gen(function* () {
      const source = { branch: null, commit: "c0ffee1", threadId: ThreadId.make("one"), what: "Lights" };
      const { updates, started, set, release } = yield* machineWith(
        { ...source, isApp: false, published: OWN.version, isOverSigned: true },
        `${OWN.version}+c0ffee1`,
      );
      set({ from: { _tag: "Nightly" } });
      yield* release("two", 11);
      yield* updates.update;
      expect(started).toEqual([]);
      expect(yield* updates.state).toMatchObject({ newer: null, problem: NOT_SIGNED });
    }).pipe(Effect.scoped),
  );

  it.effect("starts nothing that did not come whole, and says what went wrong", () =>
    Effect.gen(function* () {
      const { updates, started, set, release, files } = yield* machine;
      expect(yield* updates.state).toMatchObject({
        problem: "api.github.com has no release, or it needs a credential",
      });
      set({ mode: "itself", minimumReleaseAgeDays: 0, from: { _tag: "Nightly" } });
      yield* release("two", 11, "00".repeat(32));
      yield* updates.look;
      expect(started).toEqual([]);
      expect(yield* files).toEqual([]);
      expect(yield* updates.state).toMatchObject({ newer: "two", isUpdating: false, problem: expect.any(String) });
      set({ from: { _tag: "Stable" } });
      yield* updates.look;
      expect(yield* updates.state).toMatchObject({ newer: null, problem: expect.any(String) });
      set({ mode: "off" });
      yield* updates.look;
      expect(started).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("says with which status it was refused, and asks for no credential where it has one", () =>
    Effect.gen(function* () {
      const { updates, set, there } = yield* machine;
      const problem = Effect.andThen(
        updates.look,
        Effect.map(updates.state, (state) => state.problem),
      );
      set({ from: { _tag: "Nightly" }, credential: REF });
      expect(yield* problem).toBe("api.github.com answered 404");
      there.set(NIGHTLY, new Response(null, { status: 503 }));
      expect(yield* problem).toBe("api.github.com answered 503");
    }).pipe(Effect.scoped),
  );

  it.effect("looks where a person asks for it, also if it is not to look by itself", () =>
    Effect.gen(function* () {
      const { updates, started, set, release } = yield* machine;
      set({ mode: "off", from: { _tag: "Nightly" } });
      yield* release("0.1.0-nightly.20261226.c0ffee1", 10);
      yield* updates.look;
      expect(yield* updates.state).toMatchObject({ newer: null, checkedAt: null });
      yield* updates.check;
      expect(yield* updates.state).toMatchObject({ newer: null, problem: null, checkedAt: expect.any(Number) });
      yield* release("two", 11);
      yield* updates.check;
      expect(yield* updates.state).toMatchObject({ newer: "two", problem: null });
      expect(started).toEqual([]);
      yield* updates.update;
      expect(started).toEqual(["two"]);
      // What was seen in one place says nothing of another one.
      set({ mode: "off", from: { _tag: "Stable" } });
      yield* updates.look;
      expect(yield* updates.state).toMatchObject({ newer: null, problem: null, checkedAt: null });
    }).pipe(Effect.scoped),
  );

  it.effect("says in the log once what is in the way, until that is another thing", () => {
    const said: Array<unknown> = [];
    const logger = Logger.make(({ message }) => {
      said.push(message);
    });
    return Effect.gen(function* () {
      const { updates, set, release } = yield* machine;
      set({ mode: "itself", minimumReleaseAgeDays: 0, from: { _tag: "Nightly" } });
      yield* updates.look;
      yield* updates.look;
      yield* release("two", 11, "00".repeat(32));
      yield* updates.look;
      yield* updates.look;
      const whys = said.flatMap((one) =>
        Array.isArray(one) && one[0] === "Loft has no newer version of itself" ? [one[1]] : [],
      );
      expect(whys).toEqual([
        { why: "api.github.com has no release, or it needs a credential" },
        { why: "Checking failed. The download isn't Loft two, or it's incomplete." },
      ]);
    }).pipe(Effect.scoped, Effect.provideService(Logger.CurrentLoggers, new Set([logger])));
  });

  it.effect("shows its token to the address that it asks, and to no other that this one sends it to", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const digest = yield* Digest.Digest;
      const archive = yield* archiveOf({ "server/server.mjs": "two" });
      const shown: Array<string | undefined> = [];
      const showing = <A>(answer: A) =>
        Effect.map(HttpServerRequest.HttpServerRequest, ({ headers }) => {
          shown.push(headers["authorization"]);
          return answer;
        });
      const elsewhere = yield* serveHere(showing(HttpServerResponse.uint8Array(archive)));
      const sha256 = yield* digest.digestHex(Digest.sha256, archive);
      const about = { version: "two", built: DateTime.formatIso(at(11)), file: "two.zip", sha256 };
      const url = yield* serveHere(
        Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) =>
          showing(
            request.url.endsWith("/bundle.json")
              ? HttpServerResponse.jsonUnsafe(about)
              : HttpServerResponse.redirect(`${elsewhere}/two.zip`),
          ),
        ),
      );
      const started: Array<string> = [];
      const settings: UpdateSettings = { from: { _tag: "Address", url }, credential: REF };
      const dataDir = yield* fs.makeTempDirectoryScoped();
      const { update } = yield* makeUpdates().pipe(
        Effect.provide(successorOf(started)),
        Effect.provide([FetchHttpClient.layer, StoppingLive, inside(dataDir, () => settings)]),
        Effect.provide(Layer.mock(SupportPrograms, { prepare: () => Effect.void })),
      );
      yield* update;
      expect(started).toEqual(["two"]);
      expect(shown.at(-1)).toBeUndefined();
      expect(new Set(shown.slice(0, -1))).toEqual(new Set(["Bearer a-token"]));
    }).pipe(Effect.scoped),
  );
});
