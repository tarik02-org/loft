import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { FILES, readPluginSource } from "@loft/domain/PluginBuild";
import { PluginId } from "@loft/domain/Plugin";
import { PLUGINS, updatableId } from "@loft/domain/Updatable";
import type { UpdateSettings } from "@loft/domain/Update";
import { CredentialRef } from "@loft/domain/Credential";
import { CONTRACT_VERSION } from "@loft/plugin/contract";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as TestClock from "effect/testing/TestClock";
import { expect, it as plain, layer } from "@effect/vitest";

import { Catalog } from "../src/catalog/Catalog.ts";
import { Credentials } from "../src/credentials/Credentials.ts";
import { CredentialUses } from "../src/credentials/CredentialUses.ts";
import { makePluginBuilds } from "../src/plugins/builds.ts";
import { makeFoundPlugins } from "../src/plugins/foundPlugins.ts";
import { PluginStore } from "../src/plugins/PluginStore.ts";
import { PluginStoreTest } from "../src/plugins/PluginStoreTest.ts";
import { makePublisher, pluginFile } from "./support/kits/pluginFiles.ts";

const SAILS = PluginId.make("sails");
const fileOf = (version: string, changes?: string) =>
  pluginFile({
    id: SAILS,
    version,
    code: `throw new Error("nobody runs ${version}")`,
    ...(changes === undefined ? {} : { more: { [FILES.changes]: changes } }),
  });

type Answer = Uint8Array | object | number;
/** What is at each address now, and what was asked for: `address`, with the token if there was one. */
const world = { there: new Map<string, Answer>(), asked: Array.of<string>() };
const http = HttpClient.make((request, url) =>
  Effect.sync(() => {
    const token = request.headers["authorization"];
    world.asked.push(token === undefined ? url.href : `${url.href} as ${token}`);
    const answer = world.there.get(url.href) ?? 404;
    return HttpClientResponse.fromWeb(
      request,
      typeof answer === "number"
        ? new Response(null, { status: answer })
        : answer instanceof Uint8Array
          ? new Response(new Uint8Array(answer))
          : Response.json(answer),
    );
  }),
);
const REF = CredentialRef.make("loft/github");
const Outside = Layer.mergeAll(
  Layer.succeed(HttpClient.HttpClient, http),
  WithoutDatabase,
  Layer.mock(Catalog, { settings: Effect.succeed({}) }),
  Layer.mock(CredentialUses, { record: () => Effect.void }),
  Layer.mock(Credentials, {
    current: () => Effect.succeed({ _tag: "Secret", value: Redacted.make("a-token") }),
  }),
);
const finding = Effect.flatMap(makePluginBuilds([]), makeFoundPlugins);

plain("reads a repository or an address however somebody writes it", () => {
  const repository = { _tag: "Repository", repository: "mira/loft-tides", credential: null };
  const cases = {
    "mira/loft-tides": repository,
    " https://github.com/mira/loft-tides/ ": repository,
    "https://github.com/mira/loft-tides.git": repository,
    "https://github.com/mira/loft-tides/releases/tag/v1.0.0": repository,
    "https://example.com/tides.loft": { _tag: "Address", url: "https://example.com/tides.loft" },
    tides: undefined,
    "ftp://example.com/tides.loft": undefined,
  };
  expect(Object.fromEntries(Object.keys(cases).map((text) => [text, readPluginSource(text)]))).toEqual(cases);
});

layer(Layer.merge(NodeServices.layer, NodeCrypto.layer))("newer versions of plugins", (it) => {
  it.effect("takes the file of the newest release that has one, with its words, and says if an account is needed", () =>
    Effect.gen(function* () {
      const seen = yield* Effect.gen(function* () {
        const { find } = yield* finding;
        const api = "https://api.github.com/repos/mira/loft-sails";
        const source = { _tag: "Repository", repository: "mira/loft-sails" } as const;
        const releases = `${api}/releases?per_page=100`;
        const hidden = yield* Effect.flip(find({ ...source, credential: null }));
        world.there.set(releases, []);
        const none = yield* Effect.flip(find({ ...source, credential: null }));
        const assets = [
          { name: "notes.txt", url: `${api}/assets/1` },
          { name: "sails-1.0.0.loft", url: `${api}/assets/2` },
        ];
        const release = { html_url: "https://github.com/the-page", tag_name: "v1", draft: false, prerelease: false };
        const early = [{ name: "sails-2.0.0.loft", url: `${api}/assets/3` }];
        world.there.set(releases, [
          { ...release, body: "Not yet", draft: true, assets: early },
          { ...release, body: "Try it", prerelease: true, assets: early },
          { ...release, body: "Something else of the repository", assets: assets.slice(0, 1) },
          { ...release, body: "New sails", assets },
        ]);
        world.there.set(`${api}/assets/2`, yield* fileOf("1.0.0", "Another word"));
        world.asked.length = 0;
        const found = yield* find({ ...source, credential: REF });
        return { hidden, none, found, asked: [...world.asked] };
      }).pipe(Effect.scoped, Effect.provide([Outside, PluginStoreTest]));
      expect(seen.hidden).toMatchObject({ _tag: "NotFound", entity: "Repository" });
      expect(seen.none).toMatchObject({
        reason: { _tag: "Unavailable" },
        detail: "mira/loft-sails has no release with a file that ends with .loft",
      });
      expect(seen.found).toMatchObject({
        manifest: { id: "sails", version: "1.0.0" },
        changes: "New sails",
        page: "https://github.com/the-page",
      });
      expect(seen.asked).toEqual([
        "https://api.github.com/repos/mira/loft-sails/releases?per_page=100 as Bearer a-token",
        "https://api.github.com/repos/mira/loft-sails/assets/2 as Bearer a-token",
      ]);
    }),
  );

  it.effect("says with which status GitHub refused the list of releases, and the file", () =>
    Effect.gen(function* () {
      const { find } = yield* finding;
      const api = "https://api.github.com/repos/mira/loft-oars";
      const said = Effect.map(
        Effect.flip(find({ _tag: "Repository", repository: "mira/loft-oars", credential: null })),
        (error) => (error._tag === "Rejected" ? error.detail : error._tag),
      );
      world.there.set(`${api}/releases?per_page=100`, 503);
      expect(yield* said).toBe("GitHub answered 503");
      const assets = [{ name: "oars-1.0.0.loft", url: `${api}/assets/1` }];
      const release = { html_url: api, tag_name: "v1", body: null, draft: false, prerelease: false, assets };
      world.there.set(`${api}/releases?per_page=100`, [release]).set(`${api}/assets/1`, 403);
      expect(yield* said).toBe("GitHub answered 403");
    }).pipe(Effect.provide([Outside, PluginStoreTest]), Effect.scoped),
  );

  it.effect("finds newer versions where a plugin is from, and takes them by itself only within a major version", () =>
    Effect.gen(function* () {
      const url = "https://example.com/sails.loft";
      const { sign } = yield* makePublisher;
      const signed = (version: string) => Effect.flatMap(fileOf(version, `What ${version} brings`), sign);
      const seen = yield* Effect.gen(function* () {
        const store = yield* PluginStore;
        const { find, take, said, lookAround, updateItself } = yield* finding;
        const versions = Effect.map(store.buildsOf(SAILS), (all) => all.map(({ version }) => version));
        /** Puts a version there, and has that much time go by. */
        const later = Effect.fnUntraced(function* (version: string, hours: number) {
          world.there.set(url, yield* signed(version));
          yield* TestClock.adjust(`${hours} hours`);
          const news = yield* lookAround;
          const { newer } = (yield* said).get(SAILS) ?? {};
          return { news, newer: newer && [newer.version, newer.changes], versions: yield* versions };
        });
        world.there.set(url, yield* signed("1.0.0"));
        yield* take((yield* find({ _tag: "Address", url })).hash, { publisher: "Mira", isPerson: true });
        const steps = [yield* later("1.0.0", 7), yield* later("1.1.0", 1), yield* later("1.1.0", 7)];
        yield* updateItself(SAILS, true);
        steps.push(yield* later("1.2.0", 7), yield* later("2.0.0", 7));
        return { steps, from: (yield* said).get(SAILS)?.from };
      }).pipe(Effect.scoped, Effect.provide([Outside, PluginStoreTest]));
      expect(seen.from).toBe("example.com");
      expect(seen.steps).toEqual([
        { news: [], newer: undefined, versions: ["1.0.0"] },
        // It is not looked for so soon.
        { news: [], newer: undefined, versions: ["1.0.0"] },
        { news: [SAILS], newer: ["1.1.0", "What 1.1.0 brings"], versions: ["1.0.0"] },
        { news: [SAILS], newer: undefined, versions: ["1.2.0", "1.0.0"] },
        { news: [SAILS], newer: ["2.0.0", "What 2.0.0 brings"], versions: ["1.2.0", "1.0.0"] },
      ]);
    }),
  );

  it.effect("offers the selected GitHub release while it is too new, then takes it on the next check", () =>
    Effect.gen(function* () {
      const store = yield* PluginStore;
      const { sign } = yield* makePublisher;
      const { find, take, said, lookAround, updateItself } = yield* finding;
      const api = "https://api.github.com/repos/mira/fleet";
      const publish = Effect.fnUntraced(function* (version: string) {
        const asset = `${api}/assets/${version}`;
        const common = { html_url: api, tag_name: version, body: null, draft: false, prerelease: false };
        world.there.set(`${api}/releases?per_page=100`, [
          { ...common, security: true, assets: [{ name: "other-1.0.0.loft", url: asset }] },
          { ...common, published_at: "1970-01-01T00:00:00Z", assets: [{ name: `sails-${version}.loft`, url: asset }] },
        ]);
        world.there.set(asset, yield* Effect.flatMap(fileOf(version), sign));
      });

      yield* TestClock.setTime(0);
      yield* publish("1.0.0");
      const first = yield* find({ _tag: "Repository", repository: "mira/fleet", credential: null });
      yield* take(first.hash, { isPerson: true, publisher: "Mira" });
      yield* updateItself(SAILS, true);
      yield* publish("1.1.0");
      yield* TestClock.adjust("2 days");
      yield* lookAround;
      expect((yield* said).get(SAILS)?.newer).toMatchObject({
        version: "1.1.0",
        release: { publishedAt: "1970-01-01T00:00:00Z" },
      });
      expect((yield* store.buildsOf(SAILS))[0]?.version).toBe("1.0.0");

      yield* TestClock.adjust("1 day");
      yield* lookAround;
      expect((yield* store.buildsOf(SAILS))[0]?.version).toBe("1.1.0");
    }).pipe(Effect.provide([Outside, PluginStoreTest]), Effect.scoped),
  );

  it.effect("keeps a pinned plugin even for a security release, but still lets a person install it", () =>
    Effect.gen(function* () {
      const store = yield* PluginStore;
      const { sign } = yield* makePublisher;
      const updates: UpdateSettings = { exceptions: { [updatableId(PLUGINS, SAILS)]: "manual" } };
      const { find, take, said, lookNow, updateItself } = yield* finding.pipe(
        Effect.provide(Layer.mock(Catalog, { settings: Effect.succeed({ updates }) })),
      );
      const url = "https://example.com/pinned.loft";
      world.there.set(url, yield* Effect.flatMap(fileOf("1.0.0"), sign));
      const first = yield* find({ _tag: "Address", url });
      yield* take(first.hash, { isPerson: true, publisher: "Mira" });
      yield* updateItself(SAILS, true);
      const release = { publishedAt: "1970-01-01T00:00:00Z", security: true };
      world.there.set(url, yield* Effect.flatMap(pluginFile({ id: SAILS, version: "1.1.0", release }), sign));
      yield* lookNow;
      expect((yield* store.buildsOf(SAILS))[0]?.version).toBe("1.0.0");
      const next = yield* Effect.fromNullishOr((yield* said).get(SAILS)?.newer);
      expect(next.release).toEqual(release);
      yield* take(next.build, { isPerson: true });
      expect((yield* store.buildsOf(SAILS))[0]?.version).toBe("1.1.0");
    }).pipe(Effect.provide([Outside, PluginStoreTest]), Effect.scoped),
  );

  it.effect("offers a bundled replacement for a broken pinned plugin rather than taking it", () =>
    Effect.gen(function* () {
      const updates: UpdateSettings = { exceptions: { [updatableId(PLUGINS, SAILS)]: "manual" } };
      const { add, bring, said } = yield* finding.pipe(
        Effect.provide(Layer.mock(Catalog, { settings: Effect.succeed({ updates }) })),
      );
      yield* add(yield* fileOf("1.0.0"));
      yield* bring(yield* fileOf("1.1.0"));
      expect((yield* said).get(SAILS)?.newer?.version).toBe("1.1.0");
    }).pipe(Effect.provide([Outside, PluginStoreTest]), Effect.scoped),
  );

  it.effect("looks at once for one of which there is no version that this Loft runs", () =>
    Effect.gen(function* () {
      const store = yield* PluginStore;
      const { updateItself, lookAround } = yield* finding;
      const url = "https://example.com/other-sails.loft";
      const contract = CONTRACT_VERSION + 1;
      const { publicKey, sign } = yield* makePublisher;
      const other = { id: SAILS, name: "Sails", description: "", version: "1.2.0", contract, needs: [] };
      yield* store.putBuild("of another Loft", other, yield* pluginFile(other), publicKey);
      yield* store.trust(publicKey, "Mira");
      yield* store.follow(SAILS, { _tag: "Address", url });
      yield* updateItself(SAILS, true);
      world.there.set(url, yield* Effect.flatMap(fileOf("1.3.0"), sign));
      expect(yield* lookAround).toEqual([SAILS]);
      expect((yield* store.buildsOf(SAILS)).map(({ version }) => version)).toEqual(["1.3.0", "1.2.0"]);
    }).pipe(Effect.provide([Outside, PluginStoreTest])),
  );

  it.effect("has a person take what is not signed, and never a newer version of that by itself", () =>
    Effect.gen(function* () {
      const store = yield* PluginStore;
      const { find, take, said, updateItself, lookAround } = yield* finding;
      const url = "https://example.com/unsigned.loft";
      world.there.set(url, yield* fileOf("1.0.0"));
      const found = yield* find({ _tag: "Address", url });
      expect(found.signer).toBeNull();
      expect(yield* Effect.flip(take(found.hash, { isPerson: false }))).toMatchObject({ _tag: "SessionNeeded" });
      expect(yield* store.buildsOf(SAILS)).toEqual([]);
      yield* take(found.hash, { isPerson: true });
      yield* updateItself(SAILS, true);
      world.there.set(url, yield* fileOf("1.1.0"));
      yield* TestClock.adjust("7 hours");
      expect(yield* lookAround).toEqual([SAILS]);
      expect((yield* store.buildsOf(SAILS)).map(({ version }) => version)).toEqual(["1.0.0"]);
      expect((yield* said).get(SAILS)?.newer).toMatchObject({ version: "1.1.0", signer: null });
    }).pipe(Effect.provide([Outside, PluginStoreTest])),
  );

  it.effect("takes by itself only what the same publisher has signed, for as long as a person trusts them", () =>
    Effect.gen(function* () {
      const store = yield* PluginStore;
      const [mira, stranger] = [yield* makePublisher, yield* makePublisher];
      const { find, take, said, updateItself, lookAround, distrust } = yield* finding;
      const url = "https://example.com/signed.loft";
      const versions = Effect.map(store.buildsOf(SAILS), (all) => all.map(({ version }) => version));
      /** Puts this there, and answers which version runs after a look, and what waits for the person. */
      const later = Effect.fnUntraced(function* (file: Uint8Array) {
        world.there.set(url, file);
        yield* TestClock.adjust("7 hours");
        yield* lookAround;
        const { version, signer } = (yield* said).get(SAILS)?.newer ?? {};
        return { runs: (yield* versions)[0], waits: version, signer };
      });
      const theirs = { _tag: "Publisher", name: "Mira", fingerprint: mira.fingerprint };

      world.there.set(url, yield* Effect.flatMap(fileOf("1.1.0"), mira.sign));
      const found = yield* find({ _tag: "Address", url });
      expect(found.signer).toEqual({ ...theirs, name: null });
      expect(yield* Effect.flip(take(found.hash, { isPerson: true }))).toMatchObject({ reason: { _tag: "Invalid" } });
      expect(yield* Effect.flip(take(found.hash, { isPerson: false, publisher: "Mira" }))).toMatchObject({
        _tag: "SessionNeeded",
      });
      expect(yield* versions).toEqual([]);
      yield* take(found.hash, { isPerson: true, publisher: "Mira" });
      yield* updateItself(SAILS, true);

      // Whoever has only the place can take the signature away, or put an old version there.
      expect(yield* later(yield* fileOf("1.2.0"))).toEqual({ runs: "1.1.0", waits: "1.2.0", signer: null });
      expect(yield* later(yield* Effect.flatMap(fileOf("1.2.0"), stranger.sign))).toEqual({
        runs: "1.1.0",
        waits: "1.2.0",
        signer: { _tag: "Publisher", name: null, fingerprint: stranger.fingerprint },
      });
      expect(yield* later(yield* Effect.flatMap(fileOf("1.0.0"), mira.sign))).toMatchObject({ runs: "1.1.0" });
      expect(yield* later(yield* Effect.flatMap(fileOf("1.2.0"), mira.sign))).toEqual({ runs: "1.2.0" });
      yield* distrust(mira.fingerprint);
      expect(yield* later(yield* Effect.flatMap(fileOf("1.3.0"), mira.sign))).toEqual({
        runs: "1.2.0",
        waits: "1.3.0",
        signer: { ...theirs, name: null },
      });
    }).pipe(Effect.provide([Outside, PluginStoreTest])),
  );

  it.effect("does not take a file that was changed after it was signed for one that nobody has signed", () =>
    Effect.gen(function* () {
      const { sign } = yield* makePublisher;
      const { open } = yield* finding;
      const signed = yield* Effect.flatMap(fileOf("1.0.0"), sign);
      const changed = signed.map((byte, at) => (at === 40 ? byte ^ 1 : byte));
      expect((yield* open(signed)).signer).toMatchObject({ _tag: "Publisher" });
      expect(yield* Effect.flip(open(changed))).toMatchObject({
        reason: { _tag: "Invalid" },
        detail: expect.stringContaining("signature isn't valid"),
      });
    }).pipe(Effect.provide([Outside, PluginStoreTest])),
  );

  it.effect("looks for newer versions of the plugin itself where several are released in one repository", () =>
    Effect.gen(function* () {
      const api = "https://api.github.com/repos/mira/harbour";
      const newer = yield* Effect.gen(function* () {
        const { find, take, said, lookAround, updateItself } = yield* finding;
        const releasing = (...names: ReadonlyArray<string>) =>
          Effect.sync(() => {
            const releases = names.map((name) => ({
              html_url: `https://github.com/${name}`,
              tag_name: name,
              body: name,
              draft: false,
              prerelease: false,
              assets: [{ name, url: `${api}/assets/${name}` }],
            }));
            world.there.set(`${api}/releases?per_page=100`, releases);
          });
        world.there.set(`${api}/assets/sails-3.0.0.loft`, yield* fileOf("3.0.0"));
        world.there.set(`${api}/assets/sails-3.1.0.loft`, yield* fileOf("3.1.0"));
        yield* releasing("sails-3.0.0.loft");
        yield* take((yield* find({ _tag: "Repository", repository: "mira/harbour", credential: null })).hash, {
          isPerson: true,
        });
        yield* updateItself(SAILS, false);
        yield* releasing("sails-map-9.0.0.loft", "oars-4.0.0.loft", "sails-3.1.0.loft", "sails-3.0.0.loft");
        yield* TestClock.adjust("7 hours");
        yield* lookAround;
        return (yield* said).get(SAILS)?.newer?.version;
      }).pipe(Effect.scoped, Effect.provide([Outside, PluginStoreTest]));
      expect(newer).toBe("3.1.0");
    }),
  );
});
