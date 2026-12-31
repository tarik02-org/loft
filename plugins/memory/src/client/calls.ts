import { callLabel, callVerbs, textIn } from "@loft/plugin/client/Calls";
import type { CallLabel, CallLooks } from "@loft/plugin/client/Calls";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Schema from "effect/Schema";

const isNames = Schema.is(Schema.Array(Schema.String));

const REMEMBER = callVerbs("Remembering", "Remembered", "Didn't remember", "remembering");
const CHANGE = callVerbs("Changing", "Changed", "Didn't change", "changing");

const saved: CallLabel = ({ call, status }) => {
  const about = textIn(call, "name");
  return textIn(call, "id") === undefined
    ? `${REMEMBER[status]} ${about ?? "something"}`
    : `${CHANGE[status]} the memory${about === undefined ? "" : ` ${about}`}`;
};

const searched: CallLabel = ({ call }) => {
  const query = textIn(call, "query") ?? "";
  return query === "" ? "Looked through its memory" : `Looked in its memory for: ${Excerpt.line(query)}`;
};

/** What an agent did with its memory, in words. */
export const CALLS: CallLooks = {
  icon: "book",
  kind: "knowledge",
  together: (count) => (count === 1 ? "Used its memory" : `Used its memory ${count} times`),
  labels: {
    memory_search: searched,
    memory_get: callLabel(
      { running: "Reading", done: "Read", failed: "Read", stopped: "Read" },
      ({ arguments: given }) => {
        const names = isNames(given["names"]) ? given["names"] : [];
        return `${names.length === 1 ? "the memory" : "the memories"} ${names.join(", ")}`;
      },
    ),
    memory_save: saved,
    memory_apply: callLabel(CHANGE, (call) => `its memory: ${Excerpt.line(textIn(call, "message") ?? "")}`),
    memory_delete: callLabel(
      callVerbs("Asking to delete", "Deleted", "Didn't delete", "asking to delete"),
      () => "a memory",
    ),
  },
};
