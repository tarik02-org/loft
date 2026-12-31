import type { Job } from "@distilled.cloud/github/actions";
import type { LogLine } from "@loft/plugin-coding/contract/jobLog";
import * as TerminalText from "@loft/utils/TerminalText";

/** The mark behind the time of a line. The last one of a step that fails is where it ended. */
const ERROR = /^(?:\S+Z )?##\[error\]/;

/** Steps may fail in a job that passes, if its workflow lets them. */
export const meaningIn =
  ({ conclusion }: Pick<Job, "conclusion">) =>
  (line: string): LogLine => {
    const text = TerminalText.settledLine(line);
    return { text, isError: conclusion !== "success" && ERROR.test(text) };
  };
