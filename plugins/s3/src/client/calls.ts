import { callLabel, callVerbs, textIn } from "@loft/plugin/client/Calls";
import type { CallLooks, CallVerbs, ShownCall } from "@loft/plugin/client/Calls";
import * as Plural from "@loft/utils/Plural";

/** With the bucket that it was in: `Read logs/today in photos`. */
const at = (verbs: CallVerbs, argument: string, joint = "in") =>
  callLabel(verbs, (call: ShownCall["call"]) => {
    const [what, bucket] = [textIn(call, argument), textIn(call, "bucket")];
    return what === undefined || bucket === undefined ? bucket : `${what} ${joint} ${bucket}`;
  });

const deleted = ({ arguments: given }: ShownCall["call"]): string | undefined => {
  const [bucket, keys] = [given["bucket"], given["keys"]];
  return typeof bucket !== "string" || !Array.isArray(keys)
    ? undefined
    : `${keys.length === 1 ? String(keys[0]) : Plural.count(keys.length, "object")} in ${bucket}`;
};

/** What an agent did with buckets, in words. */
export const CALLS: CallLooks = {
  icon: "book",
  kind: "online",
  kinds: {
    s3__upload: "service",
    s3__delete: "service",
    s3__link: "service",
  },
  together: (count) => (count === 1 ? "Worked with an S3 bucket" : `Worked with S3 buckets ${count} times`),
  labels: {
    s3__buckets: () => "Looked at its S3 buckets",
    s3__list: at(callVerbs("Listing", "Listed", "Didn't list", "listing"), "prefix"),
    s3__stat: at(callVerbs("Looking at", "Looked at", "Didn't look at", "looking at"), "key"),
    s3__read: at(callVerbs("Reading", "Read", "Didn't read", "reading"), "key"),
    s3__download: at(callVerbs("Copying", "Copied", "Didn't copy", "copying"), "key", "from"),
    s3__upload: at(callVerbs("Copying", "Copied", "Didn't copy", "copying"), "from", "to"),
    s3__delete: callLabel(callVerbs("Deleting", "Deleted", "Didn't delete", "deleting"), deleted),
    s3__link: at(callVerbs("Making a link to", "Made a link to", "Made no link to", "making a link to"), "key"),
  },
};
