import * as PercentCode from "./PercentCode.ts";

// Addresses made of values that may hold what an address treats specially (`/`, `?`, `#`, `%`, spaces): the name of a
// file, a repository, an ID. Each value is encoded unless it says otherwise, so none can leave its place because somebody
// forgot to encode it. After Aperture's `url-path.ts`.
//
// A segment of `.` or `..` cannot be encoded: `new URL` takes `%2e%2e` for a step up as well. So `make` dies of one, as of
// a mistake in the code. Names from outside are asked with `canHold` where they come in, and refused there in words.
//
// Effect has no such builder: `HttpApiClient` encodes only the parameters of endpoints of an `HttpApi`, and
// `Url.setPathname` leaves `/`, `?` and `#` as they are.

class Raw {
  readonly text: string;

  constructor(text: string) {
    this.text = text;
  }
}

class Segments {
  readonly path: string;

  constructor(path: string) {
    this.path = path;
  }
}

export type Part = string | number | Raw | Segments;

/** Goes in as it is: the address of a server, or a path that this module has made. */
export const raw = (text: string): Raw => new Raw(text);

/** A value that is a path itself, `downloads/report.pdf`: its slashes stay, and what is between them is encoded. */
export const segments = (path: string): Segments => new Segments(path);

const written = (part: Part): string => {
  if (part instanceof Raw) {
    return part.text;
  }
  if (part instanceof Segments) {
    return part.path.split("/").map(PercentCode.encode).join("/");
  }
  return PercentCode.encode(String(part));
};

/** Whether a name, or a path of names, stays where an address puts it: none of its segments is `.` or `..`. */
export const canHold = (path: string): boolean =>
  !path.split("/").some((segment) => segment === "." || segment === "..");

/** `` make`/sessions/${id}/files/${name}` ``: each value is one segment. */
export const make = (literals: TemplateStringsArray, ...parts: ReadonlyArray<Part>): string => {
  const put = (writtenAs: (part: Part) => string) =>
    literals.map((literal, index) => (index === 0 ? "" : writtenAs(parts[index - 1] ?? "")) + literal).join("");
  // Whole segments, as two values may make one. What is raw has the dots that it wants, and a query may have any.
  const [path = ""] = put((part) => (part instanceof Raw ? part.text.replaceAll(".", "-") : written(part))).split(
    /[?#]/,
    1,
  );
  if (!canHold(path)) {
    throw new Error("A value of an address is `.` or `..`, which would lead to another place");
  }
  return put(written);
};
