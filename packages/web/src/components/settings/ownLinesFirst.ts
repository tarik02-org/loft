import * as Plural from "@loft/utils/Plural";

/** The lines of one error. The last one ends with a brace where what caused it follows. */
const TRACE = /^(?:[ \t]+at .*(?:\n|$))+/gm;
const PLACE = /^\s+at (?:.* \((.*)\)|(.*))$/;

/** Of a library the server says only the file, and what is the browser's own has none. */
const isOfLibrary = (line: string): boolean => {
  const [, inside, alone] = PLACE.exec(line) ?? [];
  const place = inside ?? alone ?? "";
  return /^node:|\/node_modules\//.test(place) || !/:\d+$|:\/\//.test(place);
};

/** The traces in a text as a person reads them: in each, the lines of libraries are one, after all others. */
export const ownLinesFirst = (text: string): string =>
  text.replace(TRACE, (trace) => {
    const [end = ""] = /(?: \{)?\n?$/.exec(trace) ?? [];
    const lines = trace.slice(0, trace.length - end.length).split("\n");
    const own = lines.filter((line) => !isOfLibrary(line));
    const others = lines.length - own.length;
    const [indent = ""] = /^\s+/.exec(trace) ?? [];
    const shown = others === 0 ? own : [...own, `${indent}${Plural.count(others, "line")} in libraries`];
    return `${shown.join("\n")}${end}`;
  });
