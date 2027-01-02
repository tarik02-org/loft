import { expect, layer } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { PluginId } from "@loft/domain/Plugin";
import { downloadsOf } from "@loft/domain/ReleaseFiles";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as TestClock from "effect/testing/TestClock";

import { Catalog } from "../src/catalog/Catalog.ts";
import { Credentials } from "../src/credentials/Credentials.ts";
import { CredentialUses } from "../src/credentials/CredentialUses.ts";
import { makePluginBuilds } from "../src/plugins/builds.ts";
import { makeFoundPlugins } from "../src/plugins/foundPlugins.ts";
import { PluginStore } from "../src/plugins/PluginStore.ts";
import { PluginStoreTest } from "../src/plugins/PluginStoreTest.ts";
import { codeOf, makePublisher, pluginFile } from "./support/kits/pluginFiles.ts";

const SAILS = PluginId.make("sails");
const API = "https://api.github.com/repos/mira/sails";
const SOURCE = { _tag: "Repository", repository: "mira/sails", credential: null } as const;

const fileOf = (version: string, code: string) => pluginFile({ id: SAILS, version, code });

/** Code that starts: of one that doesn't, Loft takes what it brings at once. */
const running = (description: string) => codeOf("Layer.empty", description).replace("tides", SAILS);

/** The releases of a repository, the newest first, each with one file. */
const repositoryWith = Effect.fnUntraced(function* (
  ...releases: ReadonlyArray<{
    readonly tag: string;
    readonly version: string;
    readonly code: string;
    readonly body?: string;
  }>
) {
  const files = new Map<string, Uint8Array<ArrayBuffer>>(
    yield* Effect.forEach(releases, ({ version, code }) =>
      Effect.map(fileOf(version, code), (file) => [`${API}/assets/${version}`, new Uint8Array(file)] as const),
    ),
  );
  const listed = releases.map(({ tag, version, body = null }) => ({
    html_url: `https://github.com/mira/sails/releases/tag/${tag}`,
    tag_name: tag,
    body,
    draft: false,
    prerelease: tag.includes("-nightly."),
    assets: [{ name: `sails-${version}.loft`, url: `${API}/assets/${version}` }],
  }));
  return (url: string) => {
    const file = files.get(url);
    return file === undefined ? Response.json(listed) : new Response(file);
  };
});

/** Each of the same day. */
const edgeOf = (commit: string) => `0.2.0-edge.20261226.${commit}`;

const nightlyOf = (day: number, code: string) =>
  repositoryWith({
    tag: `v0.2.0-nightly.2026122${day}.c0ffee${day}`,
    version: `0.2.0-nightly.2026122${day}.c0ffee${day}`,
    code,
  });

/** What a Loft of this version finds of plugins there. `answers` may be another repository later. */
const findingAs = Effect.fnUntraced(function* (loft: string, world: { answers: (url: string) => Response }) {
  return yield* Effect.flatMap(makePluginBuilds([]), makeFoundPlugins).pipe(
    Effect.provide(
      Layer.mergeAll(
        ConfigProvider.layer(ConfigProvider.fromUnknown({ LOFT_VERSION: loft })),
        Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request, url) =>
            Effect.sync(() => HttpClientResponse.fromWeb(request, world.answers(url.href))),
          ),
        ),
        Layer.mock(Catalog, { settings: Effect.succeed({}) }),
        Layer.mock(CredentialUses, { record: () => Effect.void }),
        Layer.mock(Credentials, {}),
      ),
    ),
  );
});

const [RELEASE, NIGHTLY] = ["0.1.0", "0.2.0-nightly.20261226.c0ffee1"];

layer(Layer.mergeAll(PluginStoreTest, WithoutDatabase, NodeServices.layer, NodeCrypto.layer))((it) => {
  it.effect(
    "takes the nightly of a plugin for a nightly or an Edge build of Loft, and else only where there is no release",
    () =>
      Effect.gen(function* () {
        const nightly = { tag: `v${NIGHTLY}`, version: NIGHTLY, code: "new" };
        const both = yield* repositoryWith(nightly, { tag: "v0.1.0", version: RELEASE, code: "old" });
        const alone = yield* repositoryWith(nightly);
        const versionFor = Effect.fnUntraced(function* (loft: string, answers: (url: string) => Response) {
          const { find } = yield* findingAs(loft, { answers });
          return (yield* find(SOURCE)).manifest.version;
        });
        expect(yield* versionFor("0.2.0-nightly.20261226.c0ffee1", both)).toBe(NIGHTLY);
        expect(yield* versionFor("0.2.0-edge.20261226.c0ffee1", both)).toBe(NIGHTLY);
        expect(yield* versionFor("0.1.0", both)).toBe(RELEASE);
        expect(yield* versionFor("0.1.0", alone)).toBe(NIGHTLY);
        expect(yield* versionFor("dev", alone)).toBe(NIGHTLY);
      }).pipe(Effect.scoped),
  );

  it.effect("says what is new in a plugin, and not what else its release has to download", () =>
    Effect.gen(function* () {
      const tag = `v${NIGHTLY}`;
      const body = `${downloadsOf("https://github.com/mira/sails", tag, { isSigned: true })}\n\n### Changes`;
      const answers = yield* repositoryWith({ tag, version: NIGHTLY, code: "new", body });
      const { find } = yield* findingAs(NIGHTLY, { answers });
      expect((yield* find(SOURCE)).changes).toBe("### Changes");
    }).pipe(Effect.scoped),
  );

  it.effect("has a plugin stay as it is where only the version of its nightly is another one", () =>
    Effect.gen(function* () {
      const store = yield* PluginStore;
      const { sign } = yield* makePublisher;
      const signed = Effect.fnUntraced(function* (day: number, code: string) {
        const answers = yield* nightlyOf(day, code);
        const version = `0.2.0-nightly.2026122${day}.c0ffee${day}`;
        const file = new Uint8Array(yield* Effect.flatMap(fileOf(version, code), sign));
        return (url: string) => (url.endsWith(version) ? new Response(file) : answers(url));
      });
      const world = { answers: yield* signed(6, "one") };
      const { find, take, updateItself, lookAround } = yield* findingAs(NIGHTLY, world);
      yield* take((yield* find(SOURCE)).hash, { isPerson: true, publisher: "Mira" });
      yield* updateItself(SAILS, true);
      const later = Effect.fnUntraced(function* (day: number, code: string) {
        world.answers = yield* signed(day, code);
        yield* TestClock.adjust("7 hours");
        return yield* lookAround;
      });
      expect(yield* later(7, "one")).toEqual([]);
      expect(yield* later(8, "two")).toEqual([SAILS]);
      const [newest] = yield* store.buildsOf(SAILS);
      expect(newest?.version).toBe("0.2.0-nightly.20261228.c0ffee8");
    }).pipe(Effect.scoped),
  );

  it.effect("has an Edge build of Loft bring its plugin, and not go back to that of a nightly before it", () =>
    Effect.gen(function* () {
      const store = yield* PluginStore;
      const world = { answers: yield* nightlyOf(6, running("nightly")) };
      const on = (version: string) => findingAs(version, world);
      const newerOf = (found: Effect.Success<ReturnType<typeof findingAs>>) =>
        Effect.map(found.said, (said) => said.get(SAILS)?.newer?.version);

      const nightly = yield* on("0.2.0-nightly.20261226.c0ffee6");
      yield* nightly.take((yield* nightly.find(SOURCE)).hash, { isPerson: true, isUntrusted: true });

      for (const commit of ["aaaaaa1", "aaaaaa2"]) {
        const loft = yield* on(edgeOf(commit));
        expect(yield* loft.bring(yield* fileOf(edgeOf(commit), running(commit)))).toBe(true);
        expect(yield* newerOf(loft)).toBe(edgeOf(commit));
        const waiting = (yield* store.found).find(({ manifest }) => manifest.version === edgeOf(commit));
        yield* loft.take(waiting?.hash ?? "", { isPerson: true, isUntrusted: true });
      }

      // Another commit than the one that was there, so that its file is not known.
      world.answers = yield* nightlyOf(6, running("an older one"));
      const loft = yield* on(edgeOf("aaaaaa2"));
      yield* loft.lookNow;
      expect(yield* newerOf(loft)).toBeUndefined();

      world.answers = yield* nightlyOf(7, running("the next day"));
      yield* loft.lookNow;
      expect(yield* newerOf(loft)).toBe("0.2.0-nightly.20261227.c0ffee7");
    }).pipe(Effect.scoped, Effect.provide(Layer.fresh(PluginStoreTest))),
  );
});
