import { isKey, placed } from "@loft/client/commands/keys";

export type Platform = "mac" | "windows" | "linux";

const NAMES: ReadonlyMap<string, string> = new Map([
  ["ArrowUp", "Up"],
  ["ArrowDown", "Down"],
  ["ArrowLeft", "Left"],
  ["ArrowRight", "Right"],
  ["BracketLeft", "["],
  ["BracketRight", "]"],
  ["Quote", "'"],
  ["Backquote", "`"],
  ["Minus", "-"],
  ["Equal", "="],
  ["Backslash", "\\"],
  ["Semicolon", ";"],
  ["Comma", ","],
  ["Period", "."],
  ["Slash", "/"],
]);
const AS_THEY_ARE = /^(?:[A-Z0-9]|F\d{1,2}|Enter|Space|Tab|Backspace|Delete|Home|End|PageUp|PageDown|Escape)$/;

/**
 * A key as Electron writes it. Nothing for one that is pressed alone or with Alt, as it writes or moves in a text: a Mac
 * would take it from whatever has the focus.
 */
export function acceleratorOf(key: string, platform: Platform): string | undefined {
  if (!isKey(key)) {
    return undefined;
  }
  const { ctrl, alt, meta, shift, key: name = "", code = name } = placed(key, platform);
  const written = NAMES.get(code) ?? (AS_THEY_ARE.test(code) ? code : undefined);
  if (written === undefined || !(ctrl || meta || /^F\d/.test(written))) {
    return undefined;
  }
  const held = [
    ...(ctrl ? ["Control"] : []),
    ...(alt ? ["Alt"] : []),
    ...(shift ? ["Shift"] : []),
    ...(meta ? [platform === "mac" ? "Command" : "Super"] : []),
  ];
  return [...held, written].join("+");
}
