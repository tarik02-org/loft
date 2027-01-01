import type { SplitPreview } from "@loft/domain/SplitPreview";
import * as Plural from "@loft/utils/Plural";

/** What it means for one of several threads in the project that is called `name` to become a project. */
export function splitWords({ files, sandboxes, hasGuests, pausesRunning }: SplitPreview, name: string) {
  const from = `“${name}”`;

  return {
    what: `The new project is inside ${from} and can have its own instructions, equipment and settings. What ${from} passes down still applies.`,
    points: [
      "You can't undo this.",
      ...(pausesRunning ? ["Work pauses after the current step and resumes in the new project."] : []),
      ...(files > 0
        ? [
            `${files === 1 ? "The file" : `The ${Plural.count(files, "file")}`} of ${from} ${files === 1 ? "is" : "are"} copied. Changes on one side don't show up on the other.`,
          ]
        : []),
      ...(sandboxes.length > 0
        ? [
            `Both use ${sandboxes.join(", ")}. If you delete ${from}, ${sandboxes.length === 1 ? "it goes" : "they go"} too.`,
          ]
        : []),
      ...(hasGuests ? [`When others write here, the agent no longer reaches the other threads of ${from}.`] : []),
    ],
  };
}
