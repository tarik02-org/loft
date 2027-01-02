import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { FontFile } from "#/text/fontFaces.ts";

/** It is no diagram, or too large. */
export class DiagramRefused extends Schema.TaggedError<DiagramRefused>()("DiagramRefused", {}) {}
/** What draws it did not come, or has a fault. */
export class DrawingFailed extends Schema.TaggedError<DrawingFailed>()("DrawingFailed", { message: Schema.String }) {}

const Failure = Schema.Union([DiagramRefused, DrawingFailed]);

/** What the page asks of the worker that draws one diagram. */
export class DiagramRpcs extends RpcGroup.make(
  /** Brings all that it needs, and answers with the fonts that it is set in, as styles. */
  Rpc.make("prepare", {
    payload: { source: Schema.String, files: Schema.Array(FontFile) },
    success: Schema.String,
    error: Failure,
  }),
  /** Takes only as long as the diagram does. */
  Rpc.make("draw", {
    payload: { source: Schema.String, width: Schema.Finite, font: Schema.String, size: Schema.Finite },
    success: Schema.Struct({
      svg: Schema.String,
      width: Schema.Finite,
      height: Schema.Finite,
      says: Schema.String,
    }),
    error: Failure,
  }),
) {}
