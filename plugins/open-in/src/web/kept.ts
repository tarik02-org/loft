import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";

import { EditorId, Way } from "../client/editors.ts";

/** What a person has said on this device. It says nothing of another one, so it is kept here alone. */
const Kept = Schema.Struct({
  /** None before the first time. */
  editor: Schema.NullOr(EditorId),
  /** By the IDs of environments; those that are not here are reached by `loft ssh`. */
  ways: Schema.Record(Schema.String, Way),
});
export type Kept = typeof Kept.Type;

const KEPT_AS = "loft/open-in";
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Kept));
const encode = Schema.encodeSync(Schema.fromJsonString(Kept));
const NONE: Kept = { editor: null, ways: {} };

let last: { readonly text: string | null; readonly kept: Kept } = { text: null, kept: NONE };
/** As it is now, also if another window has changed it. */
export function keptNow(): Kept {
  const text = localStorage.getItem(KEPT_AS);
  if (text !== last.text) {
    last = { text, kept: text === null ? NONE : Option.getOrElse(decode(text), () => NONE) };
  }
  return last.kept;
}

const listeners = new Set<() => void>();
export function keep(kept: Kept): void {
  localStorage.setItem(KEPT_AS, encode(kept));
  for (const listener of listeners) {
    listener();
  }
}
/** Says for one environment how this computer reaches it: without a way by `loft ssh`. */
export function keepWay(editor: EditorId | null, environmentId: string, way: Way | undefined): void {
  const { [environmentId]: _, ...others } = keptNow().ways;
  keep({ editor, ways: way === undefined ? others : { ...others, [environmentId]: way } });
}
/** Tells of each change, also by another window. */
export const onChange = (listener: () => void) => {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
};
export const useKept = (): Kept => useSyncExternalStore(onChange, keptNow);
