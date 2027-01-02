import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { maybe } from "./maybe.ts";

/** `v1.Status`: what a cluster says of how something went, in the answer to a request, in a watch and behind a command. */
export const Status = Schema.Struct({
  status: maybe(Schema.String),
  code: maybe(Schema.Finite),
  reason: maybe(Schema.String),
  message: maybe(Schema.String),
  details: maybe(
    Schema.Struct({
      causes: maybe(
        Schema.Array(
          Schema.Struct({
            reason: maybe(Schema.String),
            message: maybe(Schema.String),
            field: maybe(Schema.String),
          }),
        ),
      ),
    }),
  ),
});
export type Status = typeof Status.Type;

const NOTHING_SAID = (): Status => ({});
const decodeStatus = Schema.decodeUnknownOption(Status);
const decodeText = Schema.decodeOption(Schema.fromJsonString(Status));

/** Empty where it is something else, as an answer that a proxy gives in place of the cluster. */
export const statusIn = (answer: unknown): Status => Option.getOrElse(decodeStatus(answer), NOTHING_SAID);
export const statusInText = (text: string): Status => Option.getOrElse(decodeText(text), NOTHING_SAID);
