// @module-tag database
import { mentionsIn, renderMention } from "@loft/domain/Mention";
import type { Mention } from "@loft/domain/Mention";
import { fragmentId } from "@loft/domain/Reference";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Projects } from "../src/projects/Projects.ts";
import { References } from "../src/references/References.ts";
import { Search } from "../src/search/Search.ts";
import { Threads } from "../src/threads/Threads.ts";
import { environment, say, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { itemsOf } from "./support/threads.ts";

/** A citation of words that a thread has in the message at a position. */
const citing = Effect.fnUntraced(function* (
  at: Pick<Thread.Thread, "id">,
  said: string,
  words: string,
  comment?: string,
) {
  const items = yield* itemsOf(at.id);
  const position = items.findLast(({ content }) => "text" in content && content.text === said)?.position ?? 0;
  const reference = yield* (yield* References).find({ threadId: at.id, place: { _tag: "Text", position }, words });
  return renderMention({
    kind: "message",
    id: fragmentId(reference),
    label: words,
    ...(comment === undefined ? {} : { comment }),
  });
});
const sentIn = (items: ReadonlyArray<Thread.Item>) =>
  items.flatMap(({ content }) => (content._tag === "User" ? [content] : []));
/** The demo model answers `?` with all that it was given. */
const given = (items: ReadonlyArray<Thread.Item>) =>
  items.flatMap(({ content }) => (content._tag === "Assistant" ? [content.text] : [])).join("\n");

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("tells the agent what a message cites, and keeps it when the thread is gone", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const from = yield* thread([env]);
      const said = "Take the **second** database,\nthe first is busy";
      yield* say(from.id, said);
      const to = yield* thread([env]);
      const text = yield* citing(from, said, "second database, the first", "is it empty?");
      const first = yield* say(to.id, text);
      const last = yield* say(to.id, "?");
      const found = yield* (yield* Search).find({ words: "empty" });
      yield* (yield* Projects).remove([from.projectId]);
      const left = yield* itemsOf(to.id);
      const again = yield* say(to.id, text);
      const sent = sentIn(first)[0];
      const told = given(last);
      const title = from.title;
      const kept = sentIn(left);
      const later = sentIn(again)[0];

      expect(sent?.citations).toEqual([
        {
          id: expect.any(String),
          words: "second database,\nthe first",
          who: "person",
          at: expect.any(Number),
          thread: title,
        },
      ]);
      expect(told).toContain("The person says of quotation 1: is it empty?");
      expect(told).toContain('"by":"the person, earlier"');
      expect(told).toContain("second database,\nthe first\n</quotation-");
      // What the person said of it can be found.
      expect(found.threads.map(({ threadId }) => threadId)).toContain(to.id);
      expect(kept).toContainEqual(sent);
      // Written now, it has only what the message says itself.
      expect(later).not.toHaveProperty("citations");
    }),
  );

  it.effect("keeps only the place of words with a secret, and has none from another zone", () =>
    Effect.gen(function* () {
      const token = `ghp_${"a1B2".repeat(9)}`;
      const from = yield* thread([yield* environment((yield* zone).id)]);
      const said = `It is ${token}, keep it`;
      yield* say(from.id, said);
      const [mention] = mentionsIn(yield* citing(from, said, `is ${token}`));
      const link = renderMention({ ...(mention ?? { kind: "message", id: "" }), label: "Message" } satisfies Mention);
      const own = yield* say(from.id, link);
      const told = given(yield* say(from.id, "?"));
      const outside = yield* thread([yield* environment((yield* zone).id)]);
      const refused = yield* Effect.flip((yield* Threads).enqueue(outside.id, { source: "user", text: link }));
      const outcome = { sent: sentIn(own)[0], told, refused };
      expect(outcome.sent?.citations).toMatchObject([{ words: "", who: "person", thread: null }]);
      expect(outcome.told).toContain("There is a secret in the words");
      expect(outcome.refused).toMatchObject({ _tag: "Rejected", reason: { _tag: "OutsideZone" } });
    }),
  );

  it.effect("reads a comment to agents of other threads in words, and finds what is shown of it", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const from = yield* thread([env]);
      yield* say(from.id, "use the second one");
      const text = `See ${yield* citing(from, "use the second one", "second", "what of the third?")}!`;
      yield* say(from.id, text);
      const beside = yield* thread([], from.projectId);
      const read = resultOf(yield* say(beside.id, call("read_mention", { link: `loft:thread/${from.id}` })));
      const count = Effect.fnUntraced(function* (words: string) {
        const matches = yield* (yield* Search).inThread(from.id, words);
        return matches.find(({ place }) => place.position === position)?.count ?? 0;
      });
      const items = yield* itemsOf(from.id);
      const position = items.find(({ content }) => content._tag === "User" && content.text === text)?.position ?? 0;
      // The words that it cites are another message's.
      const counts = [yield* count("third"), yield* count("see second"), yield* count("the second one")];
      const all = yield* (yield* References).find({
        threadId: from.id,
        place: { _tag: "Text", position },
        words: "what of the",
      });
      const outcome = { read: read?.text, counts, all, text };
      expect(outcome.read).toContain("(of this: what of the third?)");
      expect(outcome.read).not.toContain("?comment=");
      expect(outcome.counts).toEqual([1, 1, 0]);
      // A comment is one with the link that has it.
      expect(outcome.text.slice(outcome.all.start, outcome.all.end)).toBe(outcome.text.slice(4, -1));
    }),
  );
});
