import type { CallId } from "@loft/domain/CallId";
import * as Predicate from "effect/Predicate";
import { under } from "@loft/domain/itemParts";
import type { Capture } from "@loft/domain/Capture";
import type { Citation } from "@loft/domain/Citation";
import type { ItemPlace } from "@loft/domain/Search";
import { writerOf } from "@loft/domain/Speaker";
import type { Speaker } from "@loft/domain/Speaker";
import type * as Thread from "@loft/domain/Thread";

/** A text in an item, with where the app shows it and whose words it is. */
export interface ItemText {
  readonly path: string;
  readonly text: string;
  readonly isMarkdown: boolean;
  readonly place: ItemPlace;
  readonly who: Speaker;
  /** Set where a message quotes it, so that it was said in another place. */
  readonly cited?: Citation;
}

type Kind = Omit<ItemText, "path" | "text">;

/** Where a message has the words that it quotes. */
export const CITED = "/citations/";

/** Texts at any depth of something, such as what a call was given, by their paths. */
function textsIn(value: unknown, path: string, kind: Kind): ReadonlyArray<ItemText> {
  return typeof value === "string"
    ? [Object.assign({ path, text: value }, kind)]
    : Predicate.isObjectOrArray(value)
      ? Object.entries(value).flatMap(([key, one]) => textsIn(one, under(path, key), kind))
      : [];
}

/** All texts of an item that somebody can refer to. What Loft itself says of a thread has none but its failures. */
export function textsOf({ position, content }: Pick<Thread.Item, "position" | "content">): ReadonlyArray<ItemText> {
  const said = (who: Speaker): Kind => ({ place: { _tag: "Text", position }, isMarkdown: true, who });
  const outside: Kind = { place: { _tag: "Text", position }, isMarkdown: false, who: "plugin" };
  const failed: Kind = { place: { _tag: "Error", position }, isMarkdown: false, who: "tool" };
  const called = (callId: CallId): Kind => ({
    place: { _tag: "Call", position, callId },
    isMarkdown: false,
    who: "tool",
  });
  const quoted = (citations: ReadonlyArray<Citation> = []) =>
    citations.flatMap((cited, index) =>
      textsIn(cited.words, `${CITED}${index}/words`, { ...said(cited.who), isMarkdown: false, cited }),
    );
  const captured = (captures: ReadonlyArray<Capture> = []) =>
    captures.flatMap(({ text }, index) => textsIn(text, `/captures/${index}/text`, outside));
  switch (content._tag) {
    case "User":
      return [
        ...textsIn(content.text, "/text", said(writerOf(content))),
        ...(content.lineComments ?? []).flatMap(({ comment }, index) =>
          textsIn(comment, `/lineComments/${index}/comment`, { ...said("person"), isMarkdown: false }),
        ),
        ...captured(content.captures),
        ...textsIn(content.request?.body, "/request/body", outside),
        // What is selected on the page is looked for in the message's own words first.
        ...quoted(content.citations),
      ];
    case "Report":
      return [
        ...textsIn(content.text, "/text", said("agent")),
        ...captured(content.captures),
        ...quoted(content.citations),
      ];
    case "Compaction":
      return textsIn(content.summary, "/summary", said("agent"));
    case "Plugin":
      return textsIn(content.text, "/text", outside);
    case "Wake":
      return content.happenings.flatMap((happening, index) =>
        textsIn(happening, `/happenings/${index}`, {
          place: { _tag: "Happening", position, index },
          isMarkdown: false,
          who: "plugin",
        }),
      );
    case "Assistant":
      return [
        ...textsIn(content.thinking, "/thinking", {
          place: { _tag: "Thought", position },
          isMarkdown: true,
          who: "agent",
        }),
        ...textsIn(content.text, "/text", said("agent")),
        ...content.toolCalls.flatMap(({ callId, arguments: given }, index) =>
          textsIn(given, `/toolCalls/${index}/arguments`, called(callId)),
        ),
        ...textsIn(content.error, "/error", failed),
        ...quoted(content.citations),
      ];
    case "Outcome":
    case "ToolResult":
      return [
        ...textsIn(content.byPerson, "/byPerson", { ...called(content.callId), who: "person" }),
        ...textsIn(content.text, "/text", called(content.callId)),
      ];
    case "Failure":
      return textsIn(content.text, "/text", failed);
    case "Restart":
    case "Choice":
    case "Environment":
    case "Handover":
    case "Instructions":
      return [];
  }
}
