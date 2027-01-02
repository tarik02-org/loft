import { placeLabel } from "@loft/domain/LineComment";

import { commentsOf } from "../contract/Forge.ts";
import type { Check, Pull } from "../contract/Forge.ts";
import type { Discussion } from "./reviews.ts";

// What an agent is asked. `name` is what agents call the pull request.

export const fixCheck = (name: string, check: Pick<Check, "name">): string =>
  `The check “${check.name}” of ${name} failed. Find out why, and fix it.`;

export const fixReview = (name: string): string =>
  `Read what the review of ${name} asks for. Do it, and answer its open threads.`;

export const fixConflicts = (name: string, { head, base }: Pick<Pull, "head" | "base">): string =>
  `${name} has conflicts. Merge ${base} into ${head}, and resolve them.`;

export function fixThread(name: string, thread: Discussion): string {
  const { path, line, place } = thread;
  const said = commentsOf(thread).map(({ author, body }) => `${author?.login ?? "Somebody"}: ${body}`);
  return [
    `In ${path}${place === undefined ? (line === null ? "" : `:${line}`) : ` at ${placeLabel(place)}`} of ${name}:`,
    ...said,
    "Do what is asked there.",
  ].join("\n\n");
}
