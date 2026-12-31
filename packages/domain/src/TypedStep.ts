import * as Schema from "effect/Schema";

// What an agent types into a terminal, as its call has it, and in a few words for a person.

const CONTROL = /^Ctrl\+([A-Z])$/i;
const NAMED = {
  Enter: { signs: "⏎", types: "\r" },
  Tab: { signs: "⇥", types: "\t" },
  "Shift+Tab": { signs: "⇤", types: "\u001B[Z" },
  Escape: { signs: "Esc", types: "\u001B" },
  Backspace: { signs: "⌫", types: "\u007F" },
  Delete: { signs: "⌦", types: "\u001B[3~" },
  PageUp: { signs: "Page up", types: "\u001B[5~" },
  PageDown: { signs: "Page down", types: "\u001B[6~" },
} as const;
/** Which of two ways a program gets these is for it to say. */
const MOVING = {
  ArrowUp: { signs: "↑", ends: "A" },
  ArrowDown: { signs: "↓", ends: "B" },
  ArrowRight: { signs: "→", ends: "C" },
  ArrowLeft: { signs: "←", ends: "D" },
  Home: { signs: "Home", ends: "H" },
  End: { signs: "End", ends: "F" },
} as const;
const isNamed = (key: string): key is keyof typeof NAMED => Object.hasOwn(NAMED, key);
const isMoving = (key: string): key is keyof typeof MOVING => Object.hasOwn(MOVING, key);

export const KEYS = [...Object.keys(NAMED), ...Object.keys(MOVING)];

/** What a key sends to a program; nothing if there is no such key. */
export const sentBy = (key: string, { isApplication }: { readonly isApplication: boolean }): string | undefined => {
  if (isNamed(key)) {
    return NAMED[key].types;
  }
  if (isMoving(key)) {
    return `\u001B${isApplication ? "O" : "["}${MOVING[key].ends}`;
  }
  const letter = CONTROL.exec(key)?.[1];
  return letter === undefined ? undefined : String.fromCodePoint((letter.toUpperCase().codePointAt(0) ?? 0) - 64);
};
export const isKey = (key: string): boolean => sentBy(key, { isApplication: false }) !== undefined;

/** A text, a key, or a text and then a key. */
export const TypedStep = Schema.Struct({
  text: Schema.optionalKey(Schema.String),
  key: Schema.optionalKey(Schema.String),
});
export type TypedStep = typeof TypedStep.Type;

/** In a line: `“print(1)” ⏎`. */
export const typedWords = (steps: ReadonlyArray<TypedStep>): string =>
  steps
    .flatMap(({ text, key }) => [
      ...(text === undefined || text === "" ? [] : [`“${text}”`]),
      ...(key === undefined ? [] : [isNamed(key) ? NAMED[key].signs : isMoving(key) ? MOVING[key].signs : key]),
    ])
    .join(" ");
