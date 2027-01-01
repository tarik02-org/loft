// @module-tag database
import { ASK_TOOL } from "@loft/domain/OwnTool";
import type * as Thread from "@loft/domain/Thread";
import { waitForSome } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { Threads } from "../src/threads/Threads.ts";
import { add, machine } from "./support/kits/checkouts.ts";
import { askedFor, say, start, thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, linesIn, make, resultOf, untilMade } from "./support/plain.ts";
import { linkTo } from "./support/threads.ts";

const tell = (from: Thread.ThreadId, to: Thread.ThreadId, message = "Look at the tide") =>
  Effect.map(say(from, call("tell_thread", { thread: linkTo(to), message, wait: false })), resultOf);
const look = (from: Thread.ThreadId, at: Thread.ThreadId) =>
  Effect.map(say(from, call("read_mention", { link: linkTo(at) })), (items) => resultOf(items)?.text ?? "");
/** The lines between the title and what was said. */
const standing = (text: string) => text.split("\n\n")[1]?.split("\n") ?? [];
const rested = (id: Thread.ThreadId) =>
  waitForSome("the thread at rest")(
    Effect.map(
      Effect.flatMap(Threads, ({ get }) => get(id)),
      ({ state }) => (state === "running" ? undefined : state),
    ),
  );

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("says when a message is read: at once by one that rests, and soon by one in a command", () =>
    Effect.gen(function* () {
      const { env, cwd } = yield* machine;
      const other = yield* thread([env]);
      const asker = yield* thread([], other.projectId);
      const resting = yield* tell(asker.id, other.id);
      yield* rested(other.id);
      const command = `echo >> ${cwd}/began; ${untilMade(`${cwd}/go`)}`;
      yield* start(other.id, call("bash", { at: env.name, command, description: "Wait for the tide" }));
      yield* linesIn(`${cwd}/began`, 1);
      const working = yield* tell(asker.id, other.id);
      const seen = standing(yield* look(asker.id, other.id));
      yield* make(`${cwd}/go`);
      yield* rested(other.id);
      expect(resting).toMatchObject({ isError: false });
      expect(resting?.text).toMatch(/^Sent to \[.*\)\. It is at rest, and begins with this now\.$/);
      expect(working?.text).toMatch(/ It is at work, .* before its next step, within 2 minutes\. It is in `bash`\.$/);
      expect(seen[0]).toBe('At work, in `bash`: "Wait for the tide".');
    }),
  );

  it.effect("says that the person has to answer first, and what they are asked", () =>
    Effect.gen(function* () {
      const other = yield* thread();
      const asker = yield* thread([], other.projectId);
      const question = { name: "Port", question: "Which port?", choices: [{ label: "North" }, { label: "South" }] };
      const { id } = yield* askedFor(other.id, call(ASK_TOOL, { questions: [question] }));
      const told = yield* tell(asker.id, other.id);
      const seen = standing(yield* look(asker.id, other.id));
      yield* (yield* Requests).answer(id, { _tag: "Said", said: [{ chosen: ["North"] }] });
      yield* rested(other.id);
      expect(told?.text).toContain('It waits for the person to answer "Which port?", and reads this after that.');
      expect(seen[0]).toMatch(/^At work, waits for the person to answer "Which port\?"/);
    }),
  );

  it.effect("begins a thread with where it works and what it said last", () =>
    Effect.gen(function* () {
      const { env, git, write, repository } = yield* machine;
      const [site, docs] = [yield* repository("site"), yield* repository("docs")];
      const other = yield* thread([env]);
      const asker = yield* thread([], other.projectId);
      yield* add(other.projectId, env, docs);
      yield* add(other.projectId, env, site);
      yield* git(site, "switch", "-qc", "tide");
      yield* write("site/src/a.ts", "one\n");
      yield* write("site/new.ts", "two\n");
      yield* say(other.id, call("bash", { at: env.name, cwd: site, command: "ls" }));
      yield* say(other.id, "High water is at six");
      const text = yield* look(asker.id, other.id);
      const [doing, place, said, ...more] = standing(text);
      expect(text).toMatch(/^# Thread: ".*" \(idle\)\n\nAt rest/);
      expect(doing).toBe("At rest.");
      expect(place).toContain(`Works at "${env.name}" in \`${site}\`, branch "tide", last commit `);
      expect(place).toMatch(/ "first" just now, 2 files not committed\.$/);
      expect(said).toMatch(/^Said last: ".*High water is at six/);
      expect(more).toEqual([]);
      expect(text).toContain("> High water is at six");
    }),
  );
});
