import type { DiffsHighlighter } from "@pierre/diffs";

type Token = ReturnType<DiffsHighlighter["codeToTokens"]>["tokens"][number][number];
export type TokenLine = ReadonlyArray<Token>;
/** So long the highlighter reads a line at most. It does not say of which it has left out the rest. */
const LONGEST_MILLISECONDS = 500;
type Options = Pick<Parameters<DiffsHighlighter["createStreamTokenizer"]>[0], "lang"> & { readonly theme: string };

/**
 * The lines of a code of which more is written, again and again: those that are finished are read once, and stay the
 * same objects.
 */
export function makeCodeLines(highlighter: DiffsHighlighter, { lang, theme }: Options) {
  let code: string | undefined;
  let lines: ReadonlyArray<TokenLine> = [];
  let stream: ReturnType<DiffsHighlighter["createStreamTokenizer"]> | undefined;
  /** Finished lines, and what is certain of the one after them. */
  let finished: Array<TokenLine> = [];
  let begun: Array<Token> = [];
  /** Whether it was read anew already. A line that takes too long each time stays as it is. */
  let isAgain = false;

  const stop = () => {
    stream?.dispose();
    stream = undefined;
    finished = [];
    begun = [];
  };
  const add = (chunk: string) => {
    stream ??= highlighter.createStreamTokenizer({ lang, theme });
    const from = Date.now();
    const more = stream.enqueue(chunk);
    const isWhole = Date.now() - from <= LONGEST_MILLISECONDS;
    if (more instanceof Promise) {
      // Only a highlighter in a worker answers later, and this is not one.
      throw new TypeError("The highlighter does not answer at once");
    }
    const { stable, unstable } = more;
    for (const token of stable) {
      if (token.content === "\n") {
        finished.push(begun);
        begun = [];
      } else {
        begun.push(token);
      }
    }
    const all = [...finished, [...begun, ...unstable]];
    if (!isWhole && !isAgain) {
      // What comes next would be read as what goes on after half a line, as within a comment or a string.
      stop();
      isAgain = true;
    }
    return all;
  };
  return {
    linesOf: (next: string): ReadonlyArray<TokenLine> => {
      if (next === code) {
        return lines;
      }
      const isMore = code !== undefined && next.startsWith(code);
      if (!isMore) {
        stop();
        isAgain = false;
      }
      // Most code is all there at once.
      lines = isMore
        ? add(stream === undefined ? next : next.slice(code?.length))
        : highlighter.codeToTokens(next, { lang, theme }).tokens;
      code = next;
      return lines;
    },
    stop: () => {
      stop();
      code = undefined;
    },
  };
}
