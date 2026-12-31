import type { Head } from "./Repositories.ts";

/** Reads `git status --porcelain=v2 --branch`, and `git log --format=%h %ct %s` of one commit. */
export function headIn(status: string, log: string): Omit<Head, "at"> {
  const lines = status.split("\n").filter((line) => line !== "");
  const branch = lines.find((line) => line.startsWith("# branch.head "))?.slice("# branch.head ".length);
  const [, id, seconds, subject = ""] = /^(\S+) (\d+) ?(.*)/.exec(log) ?? [];
  return {
    branch: branch === undefined || branch === "(detached)" ? null : branch,
    commit: id === undefined ? null : { id, subject, at: Number(seconds) * 1000 },
    uncommitted: lines.filter((line) => !line.startsWith("# ")).length,
  };
}
