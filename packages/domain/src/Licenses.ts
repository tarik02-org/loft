import * as Schema from "effect/Schema";

/** Something that others made and that comes along with Loft, with its terms. */
export const Noted = Schema.Struct({
  name: Schema.String,
  /** Empty where nobody knows it, or it has none. */
  version: Schema.String,
  /** As it calls that itself, such as `MIT`. */
  license: Schema.String,
  /** Where it is from, or what of it is here. */
  about: Schema.optionalKey(Schema.String),
  /** Its license and whatever else it wants to have passed on, as it has them. */
  texts: Schema.Array(Schema.String),
});
export type Noted = typeof Noted.Type;

/** What each build leaves beside what it made, and what the page of the licenses and the texts for people are made of. */
export const NOTICES_FILE = "THIRD_PARTY_NOTICES.json";
export const Notices = Schema.fromJsonString(Schema.Array(Noted));

/** Without empty lines around it. The first one may be set in, as a title is. */
const bare = (text: string) => text.replace(/^(?:[ \t]*\r?\n)+/, "").trimEnd();

/** As people read it: `(MIT AND ISC)` needs no brackets, and some only say in which of their files it is. */
const called = (license: string): string =>
  /^see license\b/i.test(license) ? "Own license" : license.replace(/^\(([^()]*)\)$/, "$1");

/** Nobody looks for a package by its scope. */
const withoutScope = (name: string) => name.replace(/^@[^/]+\//, "");

/** Each thing once, by its name: with all that is said of it wherever it is. */
export const joined = (all: Iterable<Noted>): ReadonlyArray<Noted> => {
  const found = new Map<string, Noted>();
  for (const one of all) {
    const key = `${one.name} ${one.version}`;
    const before = found.get(key);
    const about = before?.about ?? one.about;
    const licenses = [...(before?.license.split(" AND ") ?? []), ...called(one.license).split(" AND ")];
    found.set(key, {
      ...one,
      license: [...new Set(licenses)].join(" AND "),
      ...(about === undefined ? {} : { about }),
      texts: [...new Set([...(before?.texts ?? []), ...one.texts].map(bare))],
    });
  }
  return [...found.values()].toSorted(
    (one, other) =>
      withoutScope(one.name).localeCompare(withoutScope(other.name)) ||
      one.name.localeCompare(other.name) ||
      one.version.localeCompare(other.version),
  );
};

/** One in the list of all, without its texts. */
export const Listed = Schema.Struct({
  name: Noted.fields.name,
  version: Noted.fields.version,
  license: Noted.fields.license,
});
export type Listed = typeof Listed.Type;
