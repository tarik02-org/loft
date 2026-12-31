import gt from "semver/functions/gt.js";
import valid from "semver/functions/valid.js";

/** A nightly without its commit, which says nothing of the order. */
const withoutCommit = (version: string) => version.replace(/(-nightly\.\d+)\..*$/, "$1");

/** Whether a version is newer than another one. Of two nightlies of one day nobody can say, so neither is. */
export const isNewer = (version: string, than: string): boolean => {
  const [one, other] = [valid(withoutCommit(version)), valid(withoutCommit(than))];
  return one !== null && other !== null && gt(one, other);
};
