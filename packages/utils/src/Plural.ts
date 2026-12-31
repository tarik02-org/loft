/** `1 file`, `3 files`; `many` where it is not only an `s`. */
export const count = (number: number, one: string, many = `${one}s`): string =>
  `${number} ${number === 1 ? one : many}`;
