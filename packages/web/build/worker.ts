import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Plugin } from "vite-plus";

import type { Shell } from "../worker/shell.ts";

const NAME = "sw.js";
const encodeShell: (shell: Shell) => string = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/** Any other page is another version, and so is another worker. */
const versionOf = Effect.fnUntraced(function* (html: string, code: string) {
  const digest = yield* Digest.Digest;
  const hash = yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(html + code));
  return hash.slice(0, 12);
});

/** Tells the service worker, `worker/sw.ts`, of which version it is. */
export const worker = (): Plugin => ({
  name: "loft:worker",
  apply: "build",
  enforce: "post",
  config: () => ({
    build: {
      rolldownOptions: {
        input: { index: "index.html", sw: "worker/sw.ts" },
        output: {
          // Browsers know a worker by its address, so it has the same one in every version.
          entryFileNames: ({ name }) => (name === "sw" ? NAME : "assets/[name]-[hash].js"),
        },
      },
    },
  }),
  generateBundle: {
    order: "post",
    handler: (_options, bundle) => {
      const [code, page] = [bundle[NAME], bundle["index.html"]];
      if (code?.type !== "chunk" || page?.type !== "asset") {
        throw new Error(`The build has no ${NAME} or no index.html`);
      }
      return versionOf(String(page.source), code.code).pipe(
        Effect.map((version) => {
          code.code = code.code.replaceAll("LOFT_SHELL", encodeShell({ version }));
        }),
        Effect.provide(NodeCrypto.layer),
        Effect.runPromise,
      );
    },
  },
});
