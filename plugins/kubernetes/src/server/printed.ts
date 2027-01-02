import * as TerminalText from "@loft/utils/TerminalText";

/** What a log or a command prints, as a person would read it: all of it as it comes, and the end of it afterwards. */
export const makePrinted = (longest: number, print: (text: string) => void = () => undefined) => {
  const lines = TerminalText.make();
  const kept = TerminalText.keepEnd(longest);

  const take = (text: string): string => {
    kept.push(text);
    print(text);
    return text;
  };

  return {
    /** Answers the lines that are whole by now. */
    push: (bytes: Uint8Array) => take(lines.push(bytes)),
    /** Takes what is left of the last line, and answers that. */
    end: () => take(lines.end()),
    read: kept.read,
  };
};
export type Printed = ReturnType<typeof makePrinted>;
