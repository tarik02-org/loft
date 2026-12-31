import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

/** What was packed with `gzip`. */
export const gunzipped = Effect.fnUntraced(function* <E, R, Bad>(
  packed: Stream.Stream<Uint8Array, E, R>,
  onError: () => Bad,
) {
  const from = yield* Stream.toReadableStreamEffect(Stream.map(packed, (bytes) => new Uint8Array(bytes)));
  return Stream.fromReadableStream({
    evaluate: () => from.pipeThrough(new DecompressionStream("gzip")),
    onError,
  });
}, Stream.unwrap);
