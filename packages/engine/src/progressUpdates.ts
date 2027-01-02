import { SPOKEN_ARGUMENTS } from "@loft/domain/OwnTool";

/** A part of an answer, in the order in which the model wrote it. A call has the name of its tool. */
export type Block = { readonly type: "text" | "thinking" | "call"; readonly words: string };

/**
 * Claude writes notes to the person while it works: what it found, and what it does next. Anthropic's API calls them
 * progress updates, and sends them as thinking, with nothing that says so. But it puts them behind the thoughts, right
 * before the call that they introduce: so of two blocks of thinking before a call, the last is a note. One alone may be
 * either, and is taken for a thought.
 * https://platform.claude.com/docs/en/build-with-claude/thinking/progress-updates/reference
 */
const isProgressUpdate = ({ type }: Block, at: number, blocks: ReadonlyArray<Block>): boolean => {
  const next = blocks[at + 1];
  return (
    type === "thinking" &&
    blocks[at - 1]?.type === "thinking" &&
    next?.type === "call" &&
    // With these the agent speaks itself, and the note would say the same once more.
    !SPOKEN_ARGUMENTS.has(next.words)
  );
};

/** What the agent says in an answer, with its progress updates, and what it only thinks. */
export const wordsIn = (answer: ReadonlyArray<Block>): { readonly text: string; readonly thinking: string } => {
  const blocks = answer.filter(({ words }) => words !== "");
  const updates = blocks.filter(isProgressUpdate);
  const join = (type: Block["type"]) =>
    blocks.flatMap((block) => (block.type === type && !updates.includes(block) ? [block.words] : [])).join("");
  const said = [join("text"), ...updates.map(({ words }) => words)];
  return { text: said.filter((words) => words !== "").join("\n\n"), thinking: join("thinking") };
};
