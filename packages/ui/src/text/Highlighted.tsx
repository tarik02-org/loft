import { memo, Suspense, use, useEffect, useMemo } from "react";
import type { ReactNode } from "react";

import { useMode } from "#/page/appearance.ts";
import { makeCodeLines } from "#/text/codeLines.ts";
import type { TokenLine } from "#/text/codeLines.ts";
import { Boundary } from "#/trouble/Boundary.tsx";
import { readLater } from "#/trouble/later.ts";

// Code by the highlighter of `@pierre/diffs`, in colors of our own.

/** It is larger than all else that a conversation needs. Code is plain until it is here. */
const useHighlighter = readLater(() => import("#/text/highlighter.ts"));

type HighlightedProps = {
  readonly code: string;
} & (
  | { readonly language: string }
  /** For a file, whose name tells the language. */
  | { readonly path: string }
);

interface Line {
  readonly key: number;
  readonly content: ReactNode;
}

function useLines({ code, ...of }: HighlightedProps): ReadonlyArray<Line> {
  const { CODE_THEMES, highlighterFor, languageOf } = useHighlighter();
  const { highlighter, lang } = use(highlighterFor("path" in of ? languageOf(of.path) : of.language));
  const theme = CODE_THEMES[useMode()];
  const lines = useMemo(() => makeCodeLines(highlighter, { lang, theme }), [highlighter, lang, theme]);
  useEffect(() => lines.stop, [lines]);
  return lines.linesOf(code).map((tokens, key) => ({ key, content: <Tokens tokens={tokens} /> }));
}

/** Drawn again only if they are others, as those of a line that is still written. */
const Tokens = memo(function Tokens({ tokens }: { readonly tokens: TokenLine }) {
  return tokens.map((token) => (
    <span key={token.offset} style={{ color: token.color }}>
      {token.content}
    </span>
  ));
});

const plainLines = (code: string): ReadonlyArray<Line> => code.split("\n").map((content, key) => ({ key, content }));

function HighlightedLines({
  children,
  ...code
}: HighlightedProps & { readonly children: (lines: ReadonlyArray<Line>) => ReactNode }) {
  return children(useLines(code));
}

/** Lays out the lines of some code, plain until its grammar has loaded. */
export function CodeLines(props: HighlightedProps & { readonly children: (lines: ReadonlyArray<Line>) => ReactNode }) {
  const plain = props.children(plainLines(props.code));
  return (
    <Boundary instead={() => plain}>
      <Suspense fallback={plain}>
        <HighlightedLines {...props} />
      </Suspense>
    </Boundary>
  );
}

/** Each line is a block. As one text, all of it would be laid out and painted again for each letter that is written in it. */
export const Highlighted = (props: HighlightedProps) => (
  <CodeLines {...props}>
    {(lines) =>
      lines.map(({ key, content }, index) => (
        <span key={key} className="block">
          {content}
          {index < lines.length - 1 && "\n"}
        </span>
      ))
    }
  </CodeLines>
);
