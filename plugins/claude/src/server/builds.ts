import { askMaker } from "@loft/plugin/server/HarnessMaker";
import type { HarnessMaker } from "@loft/plugin/server/HarnessMaker";
import { SetupFailed } from "@loft/plugin/server/Setup";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Base64 from "effect/encoding/Base64";
import * as Hex from "effect/encoding/Hex";
import * as Result from "effect/Result";

/** The version of the program that the SDK in this plugin was made with. */
export const VERSION = "0.3.358";
/** The Claude Code that it is. An older one that a person has may not know all that the SDK asks of it. */
export const CLAUDE_CODE = "2.1.358";

/** For each platform, what npm's registry says of its package, as `program/pnpm-lock.yaml` has it. A test compares them. */
export const BUILDS: Readonly<Record<string, `sha512-${string}`>> = {
  "darwin-arm64": "sha512-JotRkabD+AyB/ZzADR04TVPAj03CNllYsBbtYiGaPXOHEsY2w/3PVGeeuIaTu14/FPSUwk/ZnqMleAxKaotJ7Q==",
  "darwin-x64": "sha512-JL6Bu3evsZkuwRsW8B7wLTwZ9Qr2jFcdIqNeT1SDavEIc2Da03N8h9FXgo9Z4igahTg5P90REJ1jjCYbCE5Hew==",
  "linux-arm64": "sha512-QsDHgSqk7X3BJf5Vuk3qsPPb1LrvL2U3efaSw3fhiFeIB+XZLW+UbVLf3Yn1NiYLw9IAKuDnAtAKi0VjtBqb/g==",
  "linux-arm64-musl": "sha512-XuB+eR3DJ521nu+QRzWJ1QRys+TAw2GSUJdiWSBTj5ZuaVGKieMKGkIY3GANNMZkXC/LVyRG4Evib7SZ7KeZ0w==",
  "linux-x64": "sha512-bZfCx2UTYBeCTNt/gPRSK+GnlHvqzbtgl0JYMsrWOh5cV71doO4Gg/cC4Qzf3cv+Jzj7Hjg5H4IG/3juMfnGXA==",
  "linux-x64-musl": "sha512-MCNxyiDsqBmsnR3eiM214BrS86P/KbKmCwKYSrok4pIIKuOJNY7ATSrcXqYDsH1ZWZZsi+bOGPPRCX/XV+wXSw==",
};

/** A package of it, as npm's registry has it at this address, and where the program is in that. */
export const packageAt = (registry: string, platform: string) => {
  const name = `claude-agent-sdk-${platform}`;
  return {
    url: `${registry.replace(/\/+$/, "")}/@anthropic-ai/${name}/-/${name}-${VERSION}.tgz`,
    from: registry,
    inside: "package/claude",
  };
};

/** Only the whole package has the time of each version. */
const Package = Schema.Struct({
  "dist-tags": Schema.Struct({ latest: Schema.String }),
  time: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
});

/** What npm says of one version of a package. */
const Published = Schema.Struct({
  version: Schema.String,
  dist: Schema.Struct({ tarball: Schema.String, integrity: Schema.TemplateLiteral(["sha512-", Schema.String]) }),
});

const ask = (from: string, name: string, version: string) =>
  askMaker(`${from}/@anthropic-ai/${name}/${version}`, from, Published);

/** Other versions of the program, each a package for each platform. Those of the SDK have the same in them. */
export const makerAt = (registry: Effect.Effect<string>): HarnessMaker => {
  const address = Effect.map(registry, (url) => url.replace(/\/+$/, ""));
  return {
    newest: Effect.gen(function* () {
      const from = yield* address;
      const said = yield* askMaker(`${from}/@anthropic-ai%2fclaude-code`, from, Package);
      if (said === undefined) {
        const latest = yield* ask(from, "claude-code", "latest");
        return latest?.version ?? (yield* new SetupFailed({ detail: `${from} doesn't have it.` }));
      }

      const tag = said["dist-tags"].latest;
      const publishedAt = said.time?.[tag];
      return publishedAt === undefined ? tag : { tag, release: { publishedAt } };
    }),
    buildFor: Effect.fnUntraced(function* (version, platform) {
      const from = yield* address;
      const said = yield* ask(from, `claude-code-${platform}`, version);
      return said === undefined
        ? undefined
        : { url: said.dist.tarball, from, sum: ["512", hexOf(said.dist.integrity)], inside: "package/claude" };
    }),
  };
};

/** A checksum as programs print it. */
export const hexOf = (integrity: `sha512-${string}`): string =>
  Hex.encode(Result.getOrThrow(Base64.decode(integrity.slice("sha512-".length))));
