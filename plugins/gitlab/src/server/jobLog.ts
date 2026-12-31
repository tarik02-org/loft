import type { LogLine } from "@loft/plugin-coding/contract/jobLog";
import * as TerminalText from "@loft/utils/TerminalText";

/** The marks that fold a job's output on GitLab's page. A line may have several, in front of its text. */
const MARKS = /section_(start|end):\d+:([^\r\n[]*)[^\r\n]*\r/g;
/** The sections that a runner still has once a job has failed. */
const AFTERWARDS = new Set([
  "after_script",
  "archive_cache_on_failure",
  "upload_artifacts_on_failure",
  "cleanup_file_variables",
]);
/** The runner's own last line. Before it may be its time, and which output it is of. */
const FAILED = /^(?:\S+Z [\da-f]{2}[OE][ +])?ERROR: Job failed/;

export const makeMeaning = () => {
  let within: string | undefined;
  return (line: string): LogLine => {
    for (const [, kind, section = ""] of line.matchAll(MARKS)) {
      if (AFTERWARDS.has(section)) {
        within = kind === "start" ? section : undefined;
      }
    }
    const text = TerminalText.settledLine(line.replaceAll(MARKS, ""));
    return { text, isError: FAILED.test(text), isAfterwards: within !== undefined };
  };
};
