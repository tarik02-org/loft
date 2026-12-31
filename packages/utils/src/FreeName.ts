/** A name that none of the others has: the one that is wanted, or with the first free number, `notes-2`. */
export const among = (taken: ReadonlySet<string>, wanted: string, separator = "-"): string => {
  let free = wanted;
  for (let number = 2; taken.has(free); number += 1) {
    free = `${wanted}${separator}${number}`;
  }
  return free;
};
