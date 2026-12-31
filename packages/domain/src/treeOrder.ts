import { prepareFileTreeInput } from "@pierre/trees/input";

/** The order that `ChangedTree` has them in, folders first: so the changes go down as the tree beside them does. */
export function inTreeOrder<File extends { readonly path: string }>(files: ReadonlyArray<File>): ReadonlyArray<File> {
  const { paths } = prepareFileTreeInput([...new Set(files.map(({ path }) => path))]);
  const places = new Map(paths.map((path, place) => [path, place]));
  const placeOf = ({ path }: File) => places.get(path) ?? paths.length;
  return files.toSorted((one, other) => placeOf(one) - placeOf(other));
}
