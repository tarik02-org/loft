import * as Effect from "effect/Effect";
import { brotliCompress, constants, gzip } from "node:zlib";

// Brotli and gzip are Node's; Effect has none.

type Done = (error: Error | null, bytes: Uint8Array) => void;
const shrinking = (start: (done: Done) => void) =>
  Effect.callback<Uint8Array, Error>((resume) => {
    start((error, bytes) => resume(error === null ? Effect.succeed(bytes) : Effect.fail(error)));
  });

/** Each as small as it gets, however long that takes. */
export const toBrotli = (bytes: Uint8Array) =>
  shrinking((done) => {
    const params = {
      [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
      [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length,
    };
    brotliCompress(bytes, { params }, done);
  });

export const toGzip = (bytes: Uint8Array) =>
  shrinking((done) => {
    gzip(bytes, { level: constants.Z_BEST_COMPRESSION }, done);
  });
