import { evidentSecret } from "@loft/domain/evidentSecret";
import { withoutHidden } from "@loft/domain/hiddenText";
import {
  LONGEST_BODY,
  LONGEST_DESCRIPTION,
  LONGEST_MESSAGE,
  LONGEST_NAME,
  LONGEST_ORIGIN,
  MOST_CHANGES,
} from "../Memory.ts";
import type { ApplyMemories, MemoryState } from "../Memory.ts";

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const problemOfText = (what: string, text: string, longest: number): string | undefined => {
  if (text.trim() === "") {
    return `The ${what} is empty`;
  }
  if (text.length > longest) {
    return `The ${what} has ${text.length} characters, and ${longest} is the most`;
  }
  if (withoutHidden(text) !== text || !text.isWellFormed()) {
    return `The ${what} has hidden characters, which people do not see. Write it without them`;
  }
  const secret = evidentSecret(text);
  return secret === undefined
    ? undefined
    : `The ${what} has a secret in it: ${secret}. Secrets are never remembered: every later conversation would see it. Write where it is kept instead, such as the name of a credential`;
};

const problemOfLine = (what: string, text: string, longest: number): string | undefined =>
  /[\r\n]/.test(text) ? `The ${what} is more than one line` : problemOfText(what, text, longest);

/** Why a memory cannot be like this, without repeating what it says. */
export function problemOfMemory({ name, description, body, origins }: MemoryState): string | undefined {
  if (name.length > LONGEST_NAME || !NAME.test(name)) {
    return `The name of a memory is up to ${LONGEST_NAME} small letters, digits and single hyphens between them, such as test-database`;
  }
  return [
    // It could be one that looks like a name.
    evidentSecret(name) === undefined ? undefined : "The name is a secret",
    problemOfLine("description", description, LONGEST_DESCRIPTION),
    problemOfText("body", body, LONGEST_BODY),
    ...origins.map(({ text }) => problemOfText("origin", text, LONGEST_ORIGIN)),
  ].find((problem) => problem !== undefined);
}

export const problemOfBatch = ({ message, changes }: ApplyMemories): string | undefined =>
  changes.length === 0 || changes.length > MOST_CHANGES
    ? `A batch has from 1 to ${MOST_CHANGES} changes`
    : problemOfLine("message", message, LONGEST_MESSAGE);
