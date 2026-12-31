import * as Exit from "effect/Exit";
import * as Effect from "effect/Effect";
import { answered, answerOf } from "@loft/utils/answering";
import type { Reason } from "@loft/utils/Reason";
import { showToast } from "#/base/toasts.tsx";

/**
 * The old way, by a selection: a page without TLS has no other. It is deprecated, and all browsers still have it. What had
 * the focus and was selected has it again afterwards.
 */
function writeSelected(text: string): void {
  const [before, selection] = [document.activeElement, document.getSelection()];
  const ranges = Array.from({ length: selection?.rangeCount ?? 0 }, (_, index) => selection?.getRangeAt(index));
  const field = document.createElement("textarea");
  field.value = text;
  // No keyboard of a phone comes up for it.
  field.readOnly = true;
  field.style.cssText = "position: fixed; top: 0; opacity: 0";
  // Beside what has the focus: a dialog takes that back from all that is outside of it.
  (before?.parentElement ?? document.body).append(field);
  field.focus({ preventScroll: true });
  field.select();
  const isCopied = document.execCommand("copy");
  field.remove();
  if (before instanceof HTMLElement) {
    before.focus({ preventScroll: true });
  }
  selection?.removeAllRanges();
  for (const range of ranges) {
    if (range !== undefined) {
      selection?.addRange(range);
    }
  }
  if (!isCopied) {
    throw new Error("The browser couldn't copy this");
  }
}

/** Browsers have none on a page without TLS, whatever its type says. */
export const clipboardOf = ({ clipboard }: { readonly clipboard?: Clipboard }) => clipboard;

/** Whether a page may ask what is on the clipboard, for a menu. What a person pastes by a key comes everywhere. */
export const canPaste = (): boolean => clipboardOf(navigator)?.readText !== undefined;

/** A text that is not here yet goes in as a promise: a browser lets a page copy only right after a click. */
const write = (text: string | Promise<string>): Promise<void> => {
  const clipboard = clipboardOf(navigator);
  if (clipboard === undefined) {
    return Promise.resolve(text).then(writeSelected);
  }
  return typeof text === "string"
    ? clipboard.writeText(text)
    : clipboard.write([
        new ClipboardItem({ "text/plain": text.then((all) => new Blob([all], { type: "text/plain" })) }),
      ]);
};

/** Copies a text, and tells then whether it did. If not, that is said. */
export const copyText = (
  text: string | Promise<string> | Effect.Effect<string, Reason>,
  onEnded?: (isCopied: boolean) => void,
): void => {
  Effect.runCallback(
    Effect.tryPromise(() => write(Effect.isEffect(text) ? answered(text) : text)),
    {
      onExit: (exit) => {
        if (Exit.isFailure(exit)) {
          showToast({ says: "Couldn't copy" });
        }
        onEnded?.(Exit.isSuccess(exit));
      },
    },
  );
};

/** Reads a text that is only shown once somebody wants to see it. If that cannot be, it is said. */
export const readText = (read: Effect.Effect<string, Reason>, onRead: (text: string) => void): void => {
  Effect.runCallback(read, {
    onExit: (exit) => {
      if (Exit.isSuccess(exit)) {
        onRead(exit.value);
      } else {
        showToast({ says: "Couldn't show it" });
      }
    },
  });
};

/** The same text for what goes on with it by an effect: what is copied may be one that is still to come. */
export const textFrom = (read: () => string | Promise<string>) => answerOf(() => Promise.resolve(read()));
