import type { EnvironmentProvider } from "@loft/plugin/server/EnvironmentProvider";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Schema from "effect/Schema";

const EVENT = 4;
const FINISHED = new Set([2, 3]);
/** The length, the type, the request and the length of the JSON. */
const HEAD = 13;
/**
 * A program that ends by itself does so long before that, and one that waits for its reader waits longer. A slow computer
 * can only make a test pass that should fail, never the other way round.
 */
const LATE = "1 second";

const Event = Schema.fromJsonString(Schema.Struct({ kind: Schema.optionalKey(Schema.String) }));
const decodeEvent = Schema.decodeUnknownSync(Event);

const joined = (one: Uint8Array, other: Uint8Array) => {
  const both = new Uint8Array(one.length + other.length);
  both.set(one);
  both.set(other, one.length);
  return both;
};

/**
 * What Pi's daemon says, as if it read what programs print only after a while: it gives up on what it has not read when
 * the program has ended. That is what it does on a computer that has no time for it.
 */
const lateReader = (give: (bytes: Uint8Array) => void, later: (read: () => void) => void) => {
  let rest = new Uint8Array();
  let isFramed = false;
  const finished = new Set<number>();

  const frame = (bytes: Uint8Array) => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const type = view.getUint8(4);
    const request = view.getUint32(5);
    const json = new TextDecoder().decode(bytes.subarray(HEAD, HEAD + view.getUint32(9)));
    if (type === EVENT && decodeEvent(json).kind === "output") {
      later(() => {
        if (!finished.has(request)) {
          give(bytes);
        }
      });
      return;
    }
    if (FINISHED.has(type)) {
      finished.add(request);
    }
    give(bytes);
  };

  return (bytes: Uint8Array) => {
    rest = joined(rest, bytes);
    if (!isFramed) {
      const lineEnd = rest.indexOf(0x0a) + 1;
      if (lineEnd === 0) {
        return;
      }
      isFramed = true;
      give(rest.slice(0, lineEnd));
      rest = rest.slice(lineEnd);
    }
    while (rest.length >= 4) {
      const length = 4 + new DataView(rest.buffer, rest.byteOffset).getUint32(0);
      if (rest.length < length) {
        return;
      }
      frame(rest.slice(0, length));
      rest = rest.slice(length);
    }
  };
};

/** Machines whose daemon comes late to what programs print. */
export const readingLate = (provider: EnvironmentProvider): EnvironmentProvider => ({
  ...provider,
  open: Effect.fnUntraced(function* (ref, argv, on) {
    if (!argv.includes("--token")) {
      return yield* provider.open(ref, argv, on);
    }
    const start = yield* FiberSet.makeRuntime();
    const stdout = lateReader(on.stdout, (read) => {
      start(Effect.delay(Effect.sync(read), LATE));
    });
    return yield* provider.open(ref, argv, { ...on, stdout });
  }),
});
