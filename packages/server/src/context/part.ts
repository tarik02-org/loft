import type { ContextPart, PartSource } from "@loft/domain/ThreadContext";
import type * as Schema from "effect/Schema";

/** Something that an agent is told, before it is known what became of it. */
export interface Part {
  /** The same for what is about the same, from one session to the next. */
  readonly id: string;
  readonly source: PartSource;
  readonly title: string;
  readonly text: string;
  /** Whether it goes on with what is before it, and is no section of its own. */
  readonly goesOn?: boolean;
  /** Of what was handed over. */
  readonly handover?: NonNullable<ContextPart["handover"]>;
  /** Of one that tells only what has changed: what the agent knows with it. Without a text only that is new. */
  readonly known?: Schema.Json;
}

/** One that has no text because of what went wrong. */
export interface LeftOut extends Omit<Part, "text"> {
  readonly problem: NonNullable<ContextPart["problem"]>;
}

/** What a session is told in place of the conversation, and what it missed: by these IDs. */
export const RECORDED = "loft/record";
export const MISSED = "loft/missed";

/** What custom instructions and their precedence note stand under in a session's prompt. */
export const INSTRUCTIONS_ORDER = "loft/order";
export const INSTRUCTIONS_PREFIX = "instructions/";
export const INSTRUCTIONS_CONTEXT_ID = "loft/instructions";
export const isInstructionPart = ({ id }: Pick<Part, "id">): boolean =>
  id === INSTRUCTIONS_ORDER || id.startsWith(INSTRUCTIONS_PREFIX);

export const LOFT: PartSource = { kind: "loft", name: "Loft" };

/** The instructions of an agent. */
export const instructionsOf = (parts: ReadonlyArray<Part>): string =>
  parts.map(({ text, goesOn }, index) => `${index === 0 ? "" : goesOn === true ? "\n" : "\n\n"}${text}`).join("");
