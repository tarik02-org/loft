import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Digest from "effect/crypto/Digest";
import * as Base64 from "effect/encoding/Base64";

import { Catalog } from "../catalog/Catalog.ts";
import { fingerprintOf } from "../credentials/fingerprint.ts";
import { DataDirectory } from "../site/DataDirectory.ts";
import { HOST_KEY_ALIAS } from "./hostKeyAlias.ts";
import { KnownHosts } from "./KnownHosts.ts";

/** As they say themselves, each on a page of its own over HTTPS, on 26 December 2026. */
const PUBLIC: Readonly<Record<string, string>> = {
  "SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU": "github.com",
  "SHA256:p2QAMXNIC1TJYWeIOttrVc98/R1BUFWu3/LiyKgUfQM": "github.com",
  "SHA256:uNiVztksCsDhcc0u9e8BujQXVUpKZIDTMczCvj3tD2s": "github.com",
  "SHA256:eUXGGm1YGsMAS7vkcx6JOJdOGHPem5gQp4taiCfCLB8": "gitlab.com",
  "SHA256:ROQFvPThGrW4RuWLoL9tq9I9zJ42fK4XywyRtbOz/EQ": "gitlab.com",
  "SHA256:HbW3g8zUjNSksFbqTiUWPWg2Bq1x8xdGUrliXFzSnUw": "gitlab.com",
  "SHA256:46OSHA1Rmj8E8ERTC6xkNcmGOw9oFxYr0WF6zWW8l1E": "bitbucket.org",
  "SHA256:FC73VB6C4OQLSCrjEayhMp9UMxS97caD/Yyi2bhW/J0": "bitbucket.org",
  "SHA256:ybgmFkzwOSotHTHLJgHO0QN8L0xErw6vd0VhFA9m3SM": "bitbucket.org",
};

/** The first name in each line of such a file that has this key. Lines with a mark, and hashed names, say none. */
const namesIn = (text: string, key: string): ReadonlyArray<string> =>
  text.split("\n").flatMap((line) => {
    const [names = "", , own] = line.trim().split(/\s+/);
    const [first = ""] = names.split(",");
    return own === key && first !== "" && !/^[#@|]/.test(first) ? [first] : [];
  });

export const makeKnownHosts = Effect.fn("makeKnownHosts")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const catalog = yield* Catalog;
  const digest = yield* Digest.Digest;
  const { path: dataDir } = yield* DataDirectory;
  const read = (name: string) => Effect.orElseSucceed(fs.readFileString(`${dataDir}/${name}`), () => "");

  return KnownHosts.of({
    named: Effect.fn("KnownHosts.named")(function* (hostKey) {
      const known = PUBLIC[yield* fingerprintOf(hostKey).pipe(Effect.provideService(Digest.Digest, digest))];
      if (known !== undefined) {
        return known;
      }
      const key = Base64.encode(hostKey);
      // Where an environment is, a person has said, and has seen its key.
      const aliases = new Set(namesIn(yield* read("known_hosts"), key));
      for (const { id, target } of yield* catalog.environments) {
        const isThis =
          target._tag === "Ssh" &&
          // One that follows something of a plugin has its key from there.
          (target.follows === undefined
            ? aliases.has(`${HOST_KEY_ALIAS}${id}`)
            : target.hostKey?.split(" ")[1] === key);
        if (isThis) {
          const { host, port } = target;
          return port === undefined || port === 22 ? host : `[${host}]:${port}`;
        }
      }
      return namesIn(yield* read("git_known_hosts"), key)[0];
    }),
  });
});

export const KnownHostsLive = Layer.effect(KnownHosts, makeKnownHosts());
