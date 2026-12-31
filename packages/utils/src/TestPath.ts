import * as PosixPath from "./PosixPath.ts";

/** Folders in which all is for tests. */
const FOLDERS: ReadonlySet<string> = new Set(["test", "tests", "__tests__", "spec", "testdata", "__snapshots__"]);

/** How files of tests are named, by those who write in a language. */
const NAMES: ReadonlyArray<RegExp> = [
  /\.(?:test|spec)\./,
  /\.snap$/,
  /_test\.(?:go|py|rb)$/,
  /_spec\.rb$/,
  /^test_.*\.py$/,
  /Tests?\.(?:java|kt|cs)$/,
];

/** Whether a file is for tests, as far as its path says. */
export const isTestPath = (path: string): boolean => {
  const name = PosixPath.name(path);
  return (
    NAMES.some((one) => one.test(name)) ||
    path
      .split("/")
      .slice(0, -1)
      .some((folder) => FOLDERS.has(folder))
  );
};
