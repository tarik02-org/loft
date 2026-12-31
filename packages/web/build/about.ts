import * as NodeServices from "@effect/platform-node/NodeServices";
import { AppAbout, APP_ABOUT } from "@loft/domain/Update";
import { checkedOut } from "@loft/plugin-build/checkedOut";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Plugin } from "vite-plus";

const encode = Schema.encodeSync(AppAbout);

/** Read by the plugin Element picker. The file is that of the server, which may have another page by then. */
const NAME = "loft-commit";

/** Leaves beside the page what it was made of, for a server that is to show it in the place of its own, and in it the commit. */
export const about = (): Plugin => ({
  name: "loft:about",
  apply: "build",
  transformIndexHtml: () =>
    checkedOut.pipe(
      Effect.map(({ commit }) => [{ tag: "meta", attrs: { name: NAME, content: commit }, injectTo: "head" as const }]),
      Effect.provide(NodeServices.layer),
      Effect.runPromise,
    ),
  generateBundle() {
    return checkedOut.pipe(
      Effect.map(({ branch, commit }) => {
        this.emitFile({ type: "asset", fileName: APP_ABOUT, source: encode({ branch, commit }) });
      }),
      Effect.provide(NodeServices.layer),
      Effect.runPromise,
    );
  },
});
