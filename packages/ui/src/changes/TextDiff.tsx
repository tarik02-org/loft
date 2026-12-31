import { useMode } from "@loft/ui/appearance";
import { CODE_THEMES } from "@loft/ui/codeTheme";
import { MultiFileDiff } from "@pierre/diffs/react";

export const useDiffOptions = () =>
  ({
    theme: CODE_THEMES,
    themeType: useMode(),
    diffStyle: "unified",
    disableFileHeader: true,
    overflow: "wrap",
  }) as const;

interface TextDiffProps {
  /** Whose ending says in which language it is. */
  readonly name: string;
  readonly before: string;
  readonly after: string;
  /** For a part of a file, whose lines have other numbers there. */
  readonly isPart?: boolean;
}

/** What has changed in a text, line by line, without a heading. */
export const TextDiff = ({ name, before, after, isPart = false }: TextDiffProps) => (
  <MultiFileDiff
    oldFile={{ name, contents: before }}
    newFile={{ name, contents: after }}
    options={{
      ...useDiffOptions(),
      disableLineNumbers: isPart,
    }}
  />
);
