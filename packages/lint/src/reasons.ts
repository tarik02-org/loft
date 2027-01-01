import type { Context } from "vite-plus/lint/plugins";

/** A reason holds on the next line only, never for a whole function or file. */
export const reasons = ({ sourceCode: source }: Context) => {
  const safety = new Set<number>();
  const boundary = new Set<number>();
  for (const comment of source.getAllComments()) {
    const match = /^(SAFETY|BOUNDARY):\s+(\S+\s+\S.*)$/.exec(comment.value.trim());
    if (match && !/^see above\.?$/i.test(match[2] ?? "")) {
      const lines = match[1] === "SAFETY" ? safety : boundary;
      lines.add(comment.loc.end.line + 1);
    }
  }

  return { safety, boundary };
};
