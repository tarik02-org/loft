import { callLabel, callVerbs, textIn } from "@loft/plugin/client/Calls";
import type { CallLooks } from "@loft/plugin/client/Calls";
import * as Plural from "@loft/utils/Plural";

const FETCH = callVerbs("Getting", "Got", "Didn't get", "getting");
const ANSWER = callVerbs("Answering", "Answered", "Didn't answer", "answering");

/** What an agent did in chats by a tool, in words. */
export const CALLS: CallLooks = {
  icon: "messages",
  kind: "chat",
  kinds: { chat__fetch_files: "online", "chat-rules__change": "loft", "chat-rules__write_to_person": "loft" },
  together: (count) => (count === 1 ? "Used a chat" : `Used chats ${count} times`),
  labels: {
    chat__send_files: callLabel(callVerbs("Sending", "Sent", "Didn't send", "sending"), (call) => {
      const { files } = call.arguments;
      const to = textIn(call, "to");
      return Array.isArray(files) && to !== undefined ? `${Plural.count(files.length, "file")} to ${to}` : undefined;
    }),
    chat__fetch_files: callLabel(FETCH, () => "the files of a message"),
    "chat-reports__report": callLabel(callVerbs("Handing on", "Handed on", "Didn't hand on", "handing on"), (call) => {
      const title = textIn(call, "title");
      return `a report${title === undefined ? "" : `: ${title}`}`;
    }),
    "chat-reports__answer": callLabel(ANSWER, () => "those who reported it"),
    "chat-rules__change": callLabel(
      callVerbs("Proposing", "Proposed", "Didn't propose", "proposing"),
      () => "a rule for a chat",
    ),
    "chat-rules__write_back": callLabel(ANSWER, () => "somebody whom the bot had turned away"),
    "chat-rules__write_to_person": callLabel(
      callVerbs("Asking how to write", "Learned how to write", "Didn't learn how to write", "asking how to write"),
      (call) => `to you in ${textIn(call, "service") ?? "your chat"}`,
    ),
  },
};
