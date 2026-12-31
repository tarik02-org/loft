import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** An IANA name, such as `Europe/Kyiv`. */
export const TimeZoneName = Schema.String.check(
  Schema.makeFilter((name) => Option.isSome(DateTime.zoneMakeNamed(name)) || "Not a time zone, such as Europe/Kyiv"),
);
