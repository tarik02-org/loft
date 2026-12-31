import { CallId } from "@loft/domain/CallId";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { expect, it } from "@effect/vitest";

import { fromPieces, inPieces } from "./LivePiece.ts";
import type { ThreadNews } from "./LivePiece.ts";
import type { AssistantItem, ThreadEvent } from "./Thread.ts";

/** What is around the text of a piece, at most. */
const FRAME = 300;

const answer = (said: Partial<AssistantItem>): AssistantItem => ({
  _tag: "Assistant",
  text: "",
  thinking: "",
  toolCalls: [],
  error: null,
  ...said,
});
const live = (said: Partial<AssistantItem> | null, outputs: Readonly<Record<string, string>> = {}): ThreadEvent => ({
  _tag: "Live",
  live: {
    partial: said === null ? null : answer(said),
    tools: Object.entries(outputs).map(([callId, output]) => ({
      callId: CallId.make(callId),
      name: "bash",
      output,
      calls: [],
    })),
  },
});
const sent = (events: ReadonlyArray<ThreadEvent>) => Stream.runCollect(inPieces(Stream.fromIterable(events)));
const read = (news: ReadonlyArray<ThreadNews>) =>
  Effect.result(Stream.runCollect(fromPieces(Stream.fromIterable(news))));
const writing = (content: string) => ({
  toolCalls: [{ callId: CallId.make("w"), name: "write", arguments: { path: "a.md", content } }],
});

it.live("comes out as it went in, whatever became of the texts", () =>
  Effect.gen(function* () {
    const events: ReadonlyArray<ThreadEvent> = [
      live(null),
      live({ thinking: "Hm" }),
      live({ thinking: "Hm, yes", text: "Hel" }),
      { _tag: "State", state: "running" },
      live({ thinking: "Hm, yes", text: "Hello 👩‍💻" }),
      // Half of a sign, and then the whole of it.
      live({ text: "Hello \uD83D" }),
      live({ text: "Hello \uD83D\uDC69" }),
      // It begins again.
      live({ text: "He was" }),
      live({ text: "No" }),
      live(writing("# A")),
      live(writing('# A\n"b"')),
      live({ toolCalls: [...writing("# A").toolCalls, { callId: CallId.make("x"), name: "bash", arguments: {} }] }),
      live(null, { a: "1\n", b: "" }),
      live(null, { b: "2\n", a: "1\n3\n" }),
      live(null, { b: "\n4" }),
      live(null),
    ];
    const news = yield* sent(events);
    expect(yield* read(JSON.parse(JSON.stringify(news)))).toMatchObject({ _tag: "Success", success: events });
  }),
);

it.live("sends a long answer about once, and not again for each word, a file that is written too", () =>
  Effect.gen(function* () {
    const words = Array.from({ length: 1000 }, (_, index) => `word${index} `);
    const upTo = (index: number) => words.slice(0, index + 1).join("");
    const whole = words.join("").length;
    const [said, written] = yield* Effect.all(
      [
        sent(words.map((_, index) => live({ text: upTo(index) }))),
        sent(words.map((_, index) => live(writing(upTo(index))))),
      ],
      { concurrency: "unbounded" },
    );
    // All of it each time would be 500 times as long.
    const most = 2 * whole + words.length * FRAME;
    expect(JSON.stringify(said).length).toBeLessThan(most);
    expect(JSON.stringify(written).length).toBeLessThan(most);
  }),
);

it.live("never makes a text with a hole when a piece did not come", () =>
  Effect.gen(function* () {
    const news = yield* sent([live({ text: "One" }), live({ text: "One two" }), live({ text: "One two three" })]);
    const [first, , last] = news;
    expect(first && last && (yield* read([first, last]))).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "PieceMissed" },
    });
    // Nor for who never got the beginning.
    expect(last && (yield* read([last]))).toMatchObject({ _tag: "Failure", failure: { _tag: "PieceMissed" } });
  }),
);
