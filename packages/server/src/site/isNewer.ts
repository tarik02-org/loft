import gt from "semver/functions/gt.js";
import valid from "semver/functions/valid.js";

/** A nightly or an Edge build by its day alone: neither the commit nor which of both it is says anything of the order. */
const byDay = (version: string) => version.replace(/-(?:nightly|edge)\.(\d+)\..*$/, "-nightly.$1");

/** Whether a version is newer than another one. Of two builds of one day nobody can say, so neither is. */
export const isNewer = (version: string, than: string): boolean => {
  const [one, other] = [valid(byDay(version)), valid(byDay(than))];
  return one !== null && other !== null && gt(one, other);
};
