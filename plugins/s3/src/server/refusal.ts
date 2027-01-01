import * as Excerpt from "@loft/utils/Excerpt";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import type { AccessKey } from "./signedAs.ts";

/** Of what a service says, whose answer may be anything. */
const LONGEST = 300;

/** Why a service did not do something. `Missing` is said of an object. */
export class S3Refusal extends Schema.TaggedError<S3Refusal>()("S3Refusal", {
  reason: Schema.Literals(["Missing", "NoBucket", "Forbidden", "Other"]),
  /** For agents and people, without anything of a key. */
  detail: Schema.String,
  /** What went wrong on the way. It is told to nobody, as it may have more in it. */
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}

const REASONS: Readonly<Record<string, S3Refusal["reason"]>> = {
  NoSuchKey: "Missing",
  NotFound: "Missing",
  NoSuchBucket: "NoBucket",
  AccessDenied: "Forbidden",
  AccessDeniedException: "Forbidden",
};

/** Some services repeat in an error what they were sent, and so who signed it. */
export const withoutKey = (text: string, { username, token }: AccessKey): string =>
  [Redacted.value(token), username].reduce((rest, part) => (part === "" ? rest : rest.replaceAll(part, "•••")), text);

/** What a service said no with, in words. `what` was asked for there. */
export const refusalOf = (
  error: { readonly _tag: string; readonly message: string },
  { name, what, key }: { readonly name: string; readonly what: string | undefined; readonly key: AccessKey },
): S3Refusal => {
  const reason = REASONS[error._tag] ?? "Other";
  const about = what === undefined ? name : `${what} in ${name}`;
  switch (reason) {
    case "Missing":
      return new S3Refusal({ reason, detail: `There is no ${about}` });
    case "NoBucket":
      return new S3Refusal({ reason, detail: `The bucket of ${name} doesn't exist` });
    case "Forbidden":
      return new S3Refusal({ reason, detail: `The access key of ${name} isn't allowed to do that` });
    case "Other": {
      const said = Excerpt.start(withoutKey(Excerpt.line(error.message) || error._tag, key), LONGEST);
      return new S3Refusal({ reason, detail: `${about}: ${said}` });
    }
  }
};
