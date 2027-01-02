/* oxlint-disable effecttsgo/unstable-api-usage -- Effect workers. */
import * as BrowserRuntime from "@effect/platform-browser/BrowserRuntime";
import * as BrowserWorkerRunner from "@effect/platform-browser/BrowserWorkerRunner";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Base64 from "effect/encoding/Base64";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as RpcServer from "effect/rpc/RpcServer";
import { PeleError } from "pele/lazy";

import { diagramOf, prepare } from "#/text/diagramOf.ts";
import { DiagramRefused, DiagramRpcs, DrawingFailed } from "#/text/diagramRpcs.ts";
import type { FontFile } from "#/text/fontFaces.ts";

// Draws one diagram, beside the page: it goes on however long that takes, and can end it.

// SAFETY: a worker has the same set of fonts as a page, but for its name, and the types here are those of a page.
const { fonts } = globalThis as unknown as Pick<Document, "fonts">;

/** Has the drawing measured in a font, and answers with what brings it along. */
const bringFont = Effect.fn("bringFont")(
  function* ({ family, weight, range, url }: FontFile) {
    const bytes = yield* HttpClient.get(url).pipe(Effect.flatMap((answer) => answer.arrayBuffer));
    const font = yield* Effect.tryPromise(() => new FontFace(family, bytes, { weight, unicodeRange: range }).load());
    fonts.add(font);
    const address = `data:font/woff2;base64,${Base64.encode(new Uint8Array(bytes))}`;
    return `@font-face{font-family:"${family}";font-weight:${weight};unicode-range:${range};src:url(${address})}`;
  },
  // Without its font it is set in one of the system.
  Effect.orElseSucceed(() => ""),
);

const failureOf = (error: unknown) =>
  error instanceof PeleError ? new DiagramRefused() : new DrawingFailed({ message: String(error) });

const HandlersLive = DiagramRpcs.toLayer({
  prepare: ({ source, files }) =>
    Effect.all(
      [
        Effect.forEach(files, bringFont, { concurrency: "unbounded" }),
        Effect.tryPromise({ try: () => prepare(source), catch: failureOf }),
      ],
      { concurrency: "unbounded" },
    ).pipe(Effect.map(([fontFaces]) => fontFaces.join(""))),
  draw: ({ source, ...room }) => Effect.try({ try: () => diagramOf(source, room), catch: failureOf }),
});

const WorkerLive = RpcServer.layer(DiagramRpcs).pipe(
  Layer.provide(HandlersLive),
  Layer.provide(FetchHttpClient.layer),
  Layer.provide(RpcServer.layerProtocolWorkerRunner),
  Layer.provide(BrowserWorkerRunner.layer),
);

BrowserRuntime.runMain(Layer.launch(WorkerLive));
