import { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { OUTLINED } from "../history/ItemStore.ts";
import { outlineOf } from "./outline.ts";

const outlined = (text: string, answer: string) =>
  Effect.map(
    outlineOf(
      { outline: () => Effect.succeed([{ position: 1, who: {}, beginsTurn: true, text, answer }]) },
      ThreadId.make("tides"),
    ),
    ({ messages }) => messages[0],
  );

it.effect("has the words of an answer without the tags of its replies, and a message as it was written", () =>
  Effect.gen(function* () {
    const reply = '<reply to="harbour-18" on="274">At **six**.</reply>';
    const message = yield* outlined(reply, `I look.\n\n${reply}`);
    expect(message?.answer).toBe("I look. At six.");
    expect(message?.text).toContain('<reply to="harbour-18" on="274">');
    const cut = `${"[](x)".repeat(120)}At six. <reply to="harb`.slice(-OUTLINED);
    expect((yield* outlined("When?", cut))?.answer).toMatch(/At six\.$/);
  }),
);
