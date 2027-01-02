import type { Command } from "@loft/plugin/client/Command";
import { PUNCTUATION_CODE_MAP, parseHotkey, validateHotkey } from "@tanstack/react-hotkeys";
import type { HotkeyChord, HotkeyPlatform, ParsedHotkeyChord } from "@tanstack/react-hotkeys";
import * as Schema from "effect/Schema";

// Which command a key means. How keys are written and matched is TanStack Hotkeys', and which one counts where is here:
// the library asks no command before it takes a key from the page, and runs all that share one.

/**
 * What has the focus when a key is pressed. `message` is the message field while it is empty, `file` a file that can be
 * changed, and `code` the editor in it.
 */
export type Place = "page" | "field" | "message" | "file" | "code" | "terminal" | "own";

/** The keys that a person has given to commands, by their IDs. None is a choice too. */
export const ChangedKeys = Schema.Record(Schema.String, Schema.Array(Schema.String));
export type ChangedKeys = typeof ChangedKeys.Type;

export interface Binding {
  readonly command: Command;
  readonly key: HotkeyChord;
}

/** Whether it can be read, as what is kept may be from another version. */
export const isKey = (text: string): text is HotkeyChord => validateHotkey(text).valid;

export const keysOf = ({ id, keys }: Command, changed: ChangedKeys): ReadonlyArray<HotkeyChord> =>
  changed[id]?.filter(isKey) ?? keys;

/** In the order they count in: where two have the same key, the one that a person gave it to goes first. */
export function bindingsOf(commands: ReadonlyArray<Command>, changed: ChangedKeys): ReadonlyArray<Binding> {
  const own = commands.filter(({ id }) => changed[id] !== undefined);
  const others = commands.filter(({ id }) => changed[id] === undefined);
  return [...own, ...others].flatMap((command) => keysOf(command, changed).map((key) => ({ command, key })));
}

const PLAIN = "`-=[]\\;',./";
const SHIFTED = '~_+{}|:"<>?';
const CODES = new Map(Object.entries(PUNCTUATION_CODE_MAP).map(([code, symbol]) => [symbol, code]));

/** A sign by the place it has on a US keyboard, as other layouts write something else there. Letters stay as they are. */
export function placed(key: HotkeyChord, platform: HotkeyPlatform): ParsedHotkeyChord {
  const parsed = parseHotkey(key, platform);
  const shifted = parsed.key === undefined ? -1 : SHIFTED.indexOf(parsed.key);
  const code = CODES.get(shifted === -1 ? (parsed.key ?? "") : PLAIN.charAt(shifted));
  if (code === undefined) {
    return parsed;
  }
  const { ctrl, alt, meta, modifiers } = parsed;
  const shift = parsed.shift || shifted !== -1;
  return { ctrl, alt, meta, shift, modifiers, code };
}

const identity = (key: HotkeyChord, platform: HotkeyPlatform): string => {
  const { ctrl, alt, meta, shift, code, key: name } = placed(key, platform);
  return [ctrl, alt, meta, shift, code ?? name].join(" ");
};
export const isSameKey = (one: HotkeyChord, other: HotkeyChord, platform: HotkeyPlatform): boolean =>
  identity(one, platform) === identity(other, platform);

/** What the editor of files does with a modifier itself: find, mark the next one, comment out. */
const OF_CODE: ReadonlySet<string> = new Set(["F", "G", "D", "/"]);
/** And with nothing else: it moves lines in and out. */
const INDENTING: ReadonlySet<string> = new Set(["BracketLeft", "BracketRight"]);
/** It saves, also where something else has that key. */
const OF_FILE = "S";

/**
 * What terminals leave to the program around them. Everything else is for what runs in them, but for Ctrl+Tab: there it
 * is the same as Tab.
 */
function leavesTerminal(key: HotkeyChord, platform: HotkeyPlatform): boolean {
  const { ctrl, meta, shift, key: name } = parseHotkey(key, platform);
  return meta || (ctrl && (shift || name === "Tab"));
}

export function isHeard({ command, key }: Binding, place: Place, platform: HotkeyPlatform): boolean {
  const { ctrl, alt, meta, key: name = "" } = parseHotkey(key, platform);
  if (place === "own") {
    return command.isOfWindow === true && (ctrl || meta);
  }
  if (place === "terminal") {
    return (command.where === undefined || command.where === "terminal") && leavesTerminal(key, platform);
  }
  if (command.where === "terminal") {
    return false;
  }
  const isInFile = place === "file" || place === "code";
  const { code = "", shift } = placed(key, platform);
  if (place === "code" && !shift && !alt && INDENTING.has(code)) {
    return false;
  }
  if (command.where === "file") {
    return isInFile;
  }
  if ((isInFile && name === OF_FILE) || (place === "code" && OF_CODE.has(name))) {
    return false;
  }
  // A field needs what writes, moves or ends in it. In an empty one there is nowhere to move.
  const isUnused = place === "message" && (name === "Escape" || (alt && name.startsWith("Arrow")));
  return place === "page" || place === "file" || ctrl || meta || /^F\d+$/.test(name) || isUnused;
}

const meet = (one: Command, other: Command): boolean =>
  one.where === undefined || other.where === undefined || one.where === other.where;

/** The other commands that a key is for already, where it would count for this one. */
export const conflictsOf = (
  command: Command,
  key: HotkeyChord,
  bindings: ReadonlyArray<Binding>,
  platform: HotkeyPlatform,
): ReadonlyArray<Command> => [
  ...new Set(
    bindings
      .filter(
        (other) =>
          other.command.id !== command.id && meet(command, other.command) && isSameKey(key, other.key, platform),
      )
      .map((other) => other.command),
  ),
];

/** Whether it is one of those that a browser uses itself, and tells no page. */
export const isKept = (key: HotkeyChord, kept: ReadonlyArray<HotkeyChord>, platform: HotkeyPlatform): boolean =>
  kept.some((other) => isSameKey(key, other, platform));

/** Whether it is for terminals only, which keep it to themselves. */
export const isOfTerminal = ({ where }: Command, key: HotkeyChord, platform: HotkeyPlatform): boolean =>
  where === "terminal" && !leavesTerminal(key, platform);

/** Those to tell of. One that a browser may keep is told of only if there is no other. */
export function shownKeys(
  command: Command,
  changed: ChangedKeys,
  kept: ReadonlyArray<HotkeyChord>,
  platform: HotkeyPlatform,
): ReadonlyArray<HotkeyChord> {
  const keys = keysOf(command, changed).filter((key) => !isOfTerminal(command, key, platform));
  const certain = keys.filter((key) => !isKept(key, kept, platform));
  return certain.length > 0 ? certain : keys;
}

/** Whether a page can do without it: without another key, these move the focus, press buttons and scroll. */
export function isFree(key: HotkeyChord, platform: HotkeyPlatform): boolean {
  const { ctrl, alt, meta, key: name = "" } = parseHotkey(key, platform);
  return ctrl || alt || meta || !/^(Enter|Space|Tab|Backspace|Delete|Home|End|Page\w+|Arrow\w+)$/.test(name);
}
