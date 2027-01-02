// @module-tag database
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { acceptHostKey, HostKeyChangedError } from "@earendil-works/pi-env";
import { waitUntil } from "@loft/domain/testing/waiting";
import { expect, layer } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ChangesLive } from "../src/changes/ChangesLive.ts";
import { KnownHostFiles } from "../src/credentials/KnownHostFiles.ts";
import { KnownHostFilesLive } from "../src/credentials/KnownHostFilesLive.ts";
import { DataDirectory } from "../src/site/DataDirectory.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

// Several servers, each with a data folder of its own, on one database.

const [ONE, OTHER] = ["AAAAone", "AAAAother"];
const lineOf = (host: string, key = ONE) => `${host} ssh-ed25519 ${key}`;
const nameOf = () => `loft-${crypto.randomUUID()}`;

class NotTrusted extends Schema.TaggedError<NotTrusted>()("NotTrusted", { isChanged: Schema.Boolean }) {}

/** A server, which had these lines in its files before it was one of several. */
const server = Effect.fnUntraced(function* (before: { readonly environments?: string; readonly git?: string } = {}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* fs.makeTempDirectoryScoped();
  yield* fs.writeFileString(`${path}/known_hosts`, before.environments ?? "");
  yield* fs.writeFileString(`${path}/git_known_hosts`, before.git ?? "");
  const files = Context.get(
    yield* Layer.build(
      Layer.fresh(KnownHostFilesLive).pipe(
        Layer.provide(Layer.fresh(ChangesLive)),
        Layer.provide(Layer.succeed(DataDirectory, { path })),
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ LOFT_CLUSTER_PORT: "5400" }))),
      ),
    ),
    KnownHostFiles,
  );
  return {
    /** What `ssh` finds there, also if nobody connects anew. */
    lies: fs.readFileString(`${path}/known_hosts`),
    known: Effect.flatMap(files.environments, (file) => fs.readFileString(file)),
    trust: (host: string, key?: string) =>
      files.add(
        Effect.tryPromise({
          try: () =>
            acceptHostKey({ host, hostKeyAlias: host, knownHostsFile: `${path}/known_hosts` }, [lineOf(host, key)]),
          catch: (cause) => new NotTrusted({ isChanged: cause instanceof HostKeyChangedError }),
        }),
      ),
    /** As `git` does it: a host that it does not know is believed, and written down. */
    meets: (host: string, key?: string) =>
      Effect.scoped(
        Effect.gen(function* () {
          const file = yield* files.forGit(yield* fs.makeTempDirectoryScoped());
          const known = (yield* fs.readFileString(file)).split("\n").find((line) => line.startsWith(`${host} `));
          if (known === undefined) {
            yield* fs.writeFileString(file, `${lineOf(host, key)}\n`, { flag: "a" });
          }
          return known === undefined ? "new" : known === lineOf(host, key) ? "same" : "changed";
        }),
      ),
  };
});

layer(Layer.mergeAll(MigratedDatabase, NodeServices.layer, NodeCrypto.layer), { excludeTestServices: true })((it) => {
  it.effect("has a key that a person trusts at one server count at the other, and refuses another one there", () =>
    Effect.gen(function* () {
      const [first, second] = [yield* server(), yield* server()];
      const host = nameOf();
      yield* first.trust(host);
      expect(yield* second.known).toContain(lineOf(host));
      expect(yield* Effect.flip(second.trust(host, OTHER))).toMatchObject({ isChanged: true });
      expect(yield* first.known).not.toContain(OTHER);
      // For a connection that begins again by itself.
      const next = nameOf();
      yield* second.trust(next);
      yield* first.lies.pipe(waitUntil("the file of the first one", (text) => text.includes(lineOf(next))));
    }),
  );

  it.effect("takes one of two keys that both servers are told at the same time", () =>
    Effect.gen(function* () {
      const [first, second] = [yield* server(), yield* server()];
      const host = nameOf();
      const both = yield* Effect.all(
        [Effect.result(first.trust(host, ONE)), Effect.result(second.trust(host, OTHER))],
        { concurrency: "unbounded" },
      );
      expect(both.map(({ _tag }) => _tag).toSorted()).toEqual(["Failure", "Success"]);
      const [one, other] = [yield* first.known, yield* second.known];
      expect(one).toBe(other);
      expect(one.split("\n").filter((line) => line.startsWith(host))).toHaveLength(1);
    }),
  );

  it.effect("knows a Git host again that the other server has met", () =>
    Effect.gen(function* () {
      const [first, second] = [yield* server(), yield* server()];
      const host = nameOf();
      expect(yield* first.meets(host)).toBe("new");
      const sql = yield* SqlClient.SqlClient;
      yield* sql`SELECT 1 FROM known_hosts WHERE line = ${lineOf(host)}`.pipe(
        waitUntil("the key to be kept", (found) => found.length === 1),
      );
      expect(yield* second.meets(host)).toBe("same");
      expect(yield* second.meets(host, OTHER)).toBe("changed");
    }),
  );
});

layer(Layer.mergeAll(MigratedDatabase, NodeServices.layer, NodeCrypto.layer), { excludeTestServices: true })((it) => {
  it.effect("brings what the first server knew alone, and not again what was taken away since", () =>
    Effect.gen(function* () {
      const before = { environments: `${lineOf("loft-studio")}\n`, git: `${lineOf("git.example")}\n` };
      yield* server(before);
      const second = yield* server({ git: `${lineOf("git.example", OTHER)}\n` });
      expect(yield* second.known).toBe(before.environments);
      expect(yield* second.meets("git.example")).toBe("same");
      yield* (yield* SqlClient.SqlClient)`DELETE FROM known_hosts WHERE name = 'known_hosts'`;
      expect(yield* (yield* server(before)).known).toBe("");
      yield* second.lies.pipe(waitUntil("the key to be gone", (text) => text === ""));
    }),
  );
});

layer(Layer.mergeAll(MigratedDatabase, NodeServices.layer, NodeCrypto.layer), { excludeTestServices: true })((it) => {
  it.effect("keeps what the server before knew where a new one starts first", () =>
    Effect.gen(function* () {
      const fresh = yield* server();
      const before = yield* server({
        environments: `${lineOf("loft-studio")}\n`,
        git: `${lineOf("git.example")}\n`,
      });
      for (const one of [fresh, before]) {
        expect(yield* one.known).toBe(`${lineOf("loft-studio")}\n`);
        expect(yield* one.meets("git.example", OTHER)).toBe("changed");
      }
    }),
  );
});
