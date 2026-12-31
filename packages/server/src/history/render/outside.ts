/**
 * What could close the tag around JSON from outside, start a new one, or say something that a person who looks at it
 * does not see. In JSON all of these are in strings, where they can be written as escapes.
 */
const TELLING = /[<>\u007F-\u009F\u2028\u2029\p{Cf}]/gu;

export const escaped = (json: string): string =>
  json.replaceAll(TELLING, (character) =>
    Array.from(
      { length: character.length },
      (_, index) => `\\u${character.charCodeAt(index).toString(16).padStart(4, "0")}`,
    ).join(""),
  );
