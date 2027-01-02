import * as Schema from "effect/Schema";

/**
 * Which programs are not in a bundle, and what each has to be: the file `SUPPORT_FILE` in its folder `link`. So these
 * hashes are signed with the bundle. A build that has all of them has no such file.
 */
export const Support = Schema.fromJsonString(
  Schema.Struct({
    /** The tag of the release that has their files. */
    release: Schema.String,
    /** By their names in a bundle. */
    programs: Schema.Record(
      Schema.String,
      Schema.Struct({
        file: Schema.String,
        /** Of the program. */
        sha256: Schema.String,
        /** Of the file, which is that packed with gzip. */
        packed: Schema.String,
      }),
    ),
  }),
);
export type Support = typeof Support.Type;
export const SUPPORT_FILE = "support.json";

/** What Loft needs at once where it runs, so a package for one system has it: by the names of Node.js for them. */
export const NEEDED_HERE: ReadonlyMap<string, ReadonlyArray<string>> = new Map([
  ["linux-x64", ["loft-cli-linux-x64"]],
  ["linux-arm64", ["loft-cli-linux-arm64"]],
  ["darwin-arm64", ["loft-cli-macos-arm64", "pi-env-darwin-arm64"]],
  ["win32-x64", ["loft-cli-windows-x64.exe", "pi-env-windows-x64"]],
]);

/** Where a program is in a bundle. */
export const placeInBundle = (name: string): string =>
  name.startsWith("pi-env-") ? `bin/${name}/pi-env${name.includes("-windows-") ? ".exe" : ""}` : `link/${name}`;
