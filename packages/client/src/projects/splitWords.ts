import type { SplitPreview } from "@loft/domain/SplitPreview";
import * as Plural from "@loft/utils/Plural";

/** What it means for a thread to become a project of its own, inside the one that is called `name`. */
export function splitWords({ files, sandboxes, hasGuests }: SplitPreview, name: string) {
  const from = `“${name}”`;
  return {
    what: `The thread moves into a new project inside ${from}. There it can have its own instructions, equipment and settings. What ${from} passes down still applies.`,
    points: [
      "You can't move the thread back.",
      ...(files > 0
        ? [
            `${files === 1 ? "The file" : `The ${Plural.count(files, "file")}`} of ${from} ${files === 1 ? "is" : "are"} copied. Changes in one project don't show up in the other.`,
          ]
        : []),
      ...(sandboxes.length > 0
        ? [
            `Both projects use ${sandboxes.join(", ")}. If you delete ${from}, ${sandboxes.length === 1 ? "it goes" : "they go"} too.`,
          ]
        : []),
      ...(hasGuests ? [`When others write here, the agent no longer reaches the other threads of ${from}.`] : []),
    ],
  };
}
