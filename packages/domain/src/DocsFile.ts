/** Whether an `Accept` would rather have Markdown than HTML. Where it wants both as much, that is if it names Markdown. */
function wantsMarkdown(accept: string): boolean {
  const all = accept.split(",").map((part) => part.split(";").map((word) => word.trim().toLowerCase()));
  /** From 0 to 1. What it names counts more than its `*`. */
  const wishFor = (type: string): number => {
    const found = [type, "text/*", "*/*"].flatMap((name) => all.filter(([one]) => one === name))[0];
    const weight = found?.find((word) => word.startsWith("q="))?.slice(2);
    return found === undefined ? 0 : Number(weight ?? 1) || 0;
  };
  const [markdown, html] = [wishFor("text/markdown"), wishFor("text/html")];
  return markdown > html || (markdown === html && markdown > 0 && all.some(([name]) => name === "text/markdown"));
}

/** The file of the documentation that a path below `/docs` is of, and whether `Accept` has a say in that. */
export const docsFile = (
  path: string,
  accept: string | undefined,
): { readonly file: string; readonly isByAccept: boolean } =>
  /\.\w+$/.test(path)
    ? { file: path, isByAccept: false }
    : {
        file: `${path === "/" ? "/index" : path}.${wantsMarkdown(accept ?? "") ? "md" : "html"}`,
        isByAccept: true,
      };
