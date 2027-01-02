// Pictures and the like, which JSON has as base64. Kept apart as bytes they take less room, and equal ones only once.

/** One of them, and where in the rest it was: what is there twice is one part with two places. */
export interface BinaryPart {
  readonly data: string;
  readonly places: ReadonlyArray<number>;
}

/** What is shorter stays where it is. */
const SHORTEST = 10_000;

/** Whether bytes of it make the same text again. */
const isExact = (base64: string): boolean =>
  base64.length % 4 === 0 && /(?:[A-Za-z0-9+/]{2}|[A-Za-z0-9+/][AEIMQUYcgkosw048]=|[AQgw]==)$/.test(base64);

/** Takes each string out that is nothing but long base64, and leaves an empty one. The rest is still JSON. */
export const takeOut = (json: string): { readonly rest: string; readonly parts: ReadonlyArray<BinaryPart> } => {
  const places = new Map<string, Array<number>>();
  const others = /[^A-Za-z0-9+/]/g;
  let rest = "";
  let taken = 0;
  let quote = json.indexOf('"');
  while (quote !== -1 && json.length - quote > SHORTEST) {
    others.lastIndex = quote + 1;
    let end = others.exec(json)?.index ?? json.length;
    if (end - quote > SHORTEST) {
      while (json[end] === "=") {
        end += 1;
      }
      const data = json.slice(quote + 1, end);
      if (json[end] === '"' && isExact(data)) {
        rest += json.slice(taken, quote + 1);
        taken = end;
        places.set(data, [...(places.get(data) ?? []), rest.length]);
        end += 1;
      }
    }
    quote = json.indexOf('"', end);
  }
  return {
    rest: rest + json.slice(taken),
    parts: [...places].map(([data, all]) => ({ data, places: all })),
  };
};

/** The text that they were taken out of. */
export const putBack = (rest: string, parts: ReadonlyArray<BinaryPart>): string => {
  let text = "";
  let given = 0;
  const all = parts.flatMap(({ data, places }) => places.map((place) => ({ data, place })));
  for (const { data, place } of all.toSorted((one, other) => one.place - other.place)) {
    text += rest.slice(given, place) + data;
    given = place;
  }
  return text + rest.slice(given);
};
