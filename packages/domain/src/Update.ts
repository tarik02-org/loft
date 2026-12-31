import * as Schema from "effect/Schema";

import { SharedCredentialRef } from "./CredentialRef.ts";

/** What becomes of a newer version of Loft: nobody looks for one, a person is told, or it is taken at once. */
export const UpdateMode = Schema.Literals(["off", "tell", "itself"]);
export type UpdateMode = typeof UpdateMode.Type;
export const USUAL_MODE: UpdateMode = "tell";

export const UpdateSource = Schema.Union([
  Schema.TaggedStruct("Stable", {}),
  Schema.TaggedStruct("Nightly", {}),
  /** A folder with `bundle.json` and the file that this names, as a release of Loft has them. */
  Schema.TaggedStruct("Address", {
    url: Schema.String.check(Schema.isPattern(/^https?:\/\/[^\s/]+/, { message: "Not an address with https://" })),
  }),
]);
export type UpdateSource = typeof UpdateSource.Type;

export const isNightly = (version: string): boolean => version.includes("-nightly.");
/** Whoever runs a nightly gets nightlies where nobody says it. */
export const usualSource = (version: string): UpdateSource => ({ _tag: isNightly(version) ? "Nightly" : "Stable" });

/** What a build of Loft was made of. */
export const BuildSource = Schema.Struct({
  /** None where no branch was checked out, as in CI. */
  branch: Schema.NullOr(Schema.String),
  /** Short, and with `-dirty` where files differed from it. */
  commit: Schema.String,
});
export type BuildSource = typeof BuildSource.Type;
/** What a build of the app alone says of itself, in the file `APP_ABOUT` beside its page. */
export const AppAbout = Schema.fromJsonString(BuildSource);
export const APP_ABOUT = "about.json";
/** Where the server itself leads back to its own app, also where the other one shows nothing. */
export const BACK_PATH = "/back";
/** What the server says with the page, by its name, where that is of a build that an agent has made. */
export const APP_BUILD = "loft-app-build";
/** For people: `own-build · c0ffee1`. */
export const describeSource = ({ branch, commit }: BuildSource): string =>
  [...(branch === null ? [] : [branch]), commit.replace(/-dirty$/, " with uncommitted changes")].join(" · ");

/** Builds of Loft that agents have made have a name behind the version that they are made of. */
export const isOwnBuild = (version: string): boolean => version.includes("+");

export const UpdateSettings = Schema.Struct({
  mode: Schema.optionalKey(UpdateMode),
  /** The same for other things than Loft, by their kinds: `Updatable.ts`. */
  kinds: Schema.optionalKey(Schema.Record(Schema.String, UpdateMode)),
  /** `usualSource` of the published version where nobody says it. */
  from: Schema.optionalKey(UpdateSource),
  /** Whose token is shown where releases are private. */
  credential: Schema.optionalKey(SharedCredentialRef),
});
export type UpdateSettings = typeof UpdateSettings.Type;
