import type { PullFile } from "../contract/Forge.ts";

/** As git writes the changes of a file: hosts leave out what stands before its hunks. */
export const patchOf = ({ path, from, kind, patch }: Omit<PullFile, "added" | "removed">): string =>
  patch === null
    ? ""
    : [
        `diff --git a/${from ?? path} b/${path}`,
        kind === "Added" ? "--- /dev/null" : `--- a/${from ?? path}`,
        kind === "Deleted" ? "+++ /dev/null" : `+++ b/${path}`,
        patch.endsWith("\n") ? patch : `${patch}\n`,
      ].join("\n");
