import { FileMovedOn, markOfText } from "@loft/domain/FilePlace";
import type { EditedText } from "@loft/domain/FilePlace";
import * as PlainText from "@loft/utils/PlainText";
import * as Effect from "effect/Effect";

const encoder = new TextEncoder();
/** Who reads a text is not shown it, so it is not in what comes back either. */
const BYTE_ORDER_MARK = encoder.encode("\uFEFF");
const isMarked = (bytes: Uint8Array) => BYTE_ORDER_MARK.every((byte, index) => bytes[index] === byte);

/**
 * What to write for a text that a person has changed; nothing where the file has it already, as when the same is sent
 * twice. Fails if the file is not what they began with. `now` is what is in it; nothing if there is none.
 */
export const editedBytes = Effect.fnUntraced(function* (
  now: Uint8Array | undefined,
  { before, text }: EditedText,
): Effect.fn.Return<Uint8Array | undefined, FileMovedOn> {
  const there = now === undefined ? null : PlainText.of(now);
  if (there === text) {
    return undefined;
  }
  if ((typeof there === "string" ? markOfText(there) : there) !== before) {
    return yield* new FileMovedOn();
  }
  const bytes = encoder.encode(text);
  return now !== undefined && isMarked(now) ? new Uint8Array([...BYTE_ORDER_MARK, ...bytes]) : bytes;
});
