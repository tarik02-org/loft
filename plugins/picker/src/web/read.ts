import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** A file of the app did not come. */
export class NotRead extends Schema.TaggedError<NotRead>()("NotRead", { cause: Schema.Defect() }) {}

const ask = (address: string, signal: AbortSignal) => fetch(address, { signal });

/** A file that lies beside the page. */
export const read = Effect.fnUntraced(function* (address: string) {
  const response = yield* Effect.tryPromise({
    try: (signal) => ask(address, signal),
    catch: (cause) => new NotRead({ cause }),
  });
  if (!response.ok) {
    return yield* new NotRead({ cause: response.status });
  }
  return yield* Effect.tryPromise({ try: () => response.text(), catch: (cause) => new NotRead({ cause }) });
});
