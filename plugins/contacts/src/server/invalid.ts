import { Rejected } from "@loft/domain/error";

/** Why something cannot be, for whoever wants it. */
export const invalid = (detail: string) => new Rejected({ reason: { _tag: "Invalid" }, detail });
