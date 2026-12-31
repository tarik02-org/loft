/** The folders on the way to a path and the path itself, without the root: `/a/b` gives `/a` and `/a/b`. */
export const stepsTo = (path: string): ReadonlyArray<string> => {
  const parts = path.split("/").slice(1);
  return path === "/" ? [] : parts.map((_, index) => `/${parts.slice(0, index + 1).join("/")}`);
};
