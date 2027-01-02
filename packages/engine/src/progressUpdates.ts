/** What a model said in an answer, in its order. */
export type Part =
  | { readonly _tag: "Text" | "Thought"; readonly words: string }
  | { readonly _tag: "Call"; readonly name: string };

export interface Written {
  readonly model: string;
  /** How much of the answer went to thinking; left out as long as the provider has not said it. */
  readonly thinkingTokens?: number | undefined;
}

/** Those that may write progress updates, as Anthropic lists them, and the ones to come. */
const WRITES_UPDATES = /claude-(?:(?:fable|mythos)-[5-9]|(?:opus|sonnet)-(?:5[.-][5-9]|[6-9]))(?!\d)/;

/** With these the agent speaks itself, so that a summary beside it would say the same once more. */
const SPEAKS: ReadonlySet<string> = new Set(["finish", "say"]);

/**
 * A note to the person that the API sums up and sends as a block of thinking, right before the call that it introduces.
 * Nothing in it says so. There is at most one for a call, after any thought, and it is not counted as thinking.
 * https://platform.claude.com/docs/en/build-with-claude/thinking/progress-updates/reference
 */
const mayBeUpdate = (parts: ReadonlyArray<Part>, at: number, { model }: Written): boolean => {
  const part = parts[at];
  const next = parts[at + 1];
  return (
    part?._tag === "Thought" &&
    part.words.trim() !== "" &&
    next?._tag === "Call" &&
    !SPEAKS.has(next.name) &&
    WRITES_UPDATES.test(model)
  );
};
const isUpdate = (parts: ReadonlyArray<Part>, at: number, written: Written): boolean =>
  mayBeUpdate(parts, at, written) && (parts[at - 1]?._tag === "Thought" || written.thinkingTokens === 0);

/** Whether it takes the tokens to say what its blocks are. */
export const needsTokens = (parts: ReadonlyArray<Part>, written: Written): boolean =>
  written.thinkingTokens === undefined &&
  parts.some((_, at) => mayBeUpdate(parts, at, written) && !isUpdate(parts, at, written));

/** The words of the agent and its thoughts. What may be either is a thought. */
export const wordsIn = (
  parts: ReadonlyArray<Part>,
  written: Written,
): { readonly text: string; readonly thinking: string } => {
  let text = "";
  let thinking = "";
  let isAfterUpdate = false;
  for (const [at, part] of parts.entries()) {
    if (part._tag === "Call") {
      continue;
    }
    const isOne = isUpdate(parts, at, written);
    if (part._tag === "Thought" && !isOne) {
      thinking += part.words;
      continue;
    }
    text += `${text !== "" && (isOne || isAfterUpdate) ? "\n\n" : ""}${part.words}`;
    isAfterUpdate = isOne;
  }
  return { text, thinking };
};
