// @module-tag database
import { ModelId } from "@loft/domain/Model";
import type { NewLineComment } from "@loft/domain/LineComment";
import { RepositoryId } from "@loft/domain/Repository";
import type * as Thread from "@loft/domain/Thread";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { EnvironmentPrograms } from "../src/environments/EnvironmentPrograms.ts";
import { References } from "../src/references/References.ts";
import { Folders } from "../src/folders/Folders.ts";
import { Search } from "../src/search/Search.ts";
import { Threads } from "../src/threads/Threads.ts";
import { environment, say, settled, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { lastPosition } from "./support/threads.ts";

const commentOn = (
  id: string,
  more: Partial<Extract<NewLineComment, { readonly _tag: "Lines" }>> = {},
): NewLineComment => ({
  _tag: "Lines",
  of: { _tag: "Repository", id: RepositoryId.make(id), since: "commit" },
  path: "src/tides/predict.ts",
  first: { side: "new", number: 12 },
  last: { side: "new", number: 13 },
  lines: [
    { old: null, new: 12, text: "const half = day / 2;" },
    { old: null, new: 13, text: "return half;" },
  ],
  count: 2,
  above: [{ old: 11, new: null, text: "return day;" }],
  below: [{ old: 12, new: 14, text: "}" }],
  comment: "is the ebb as long?",
  ...more,
});

/** Sends what only a message of the app has. */
const send = Effect.fnUntraced(function* (
  id: Thread.ThreadId,
  text: string,
  lineComments: ReadonlyArray<NewLineComment>,
) {
  const before = yield* lastPosition(id);
  yield* (yield* Threads).enqueue(id, { source: "user", text, lineComments });
  yield* (yield* AgentRunner).wake(id);
  return yield* settled(id, before);
});
const sentIn = (items: ReadonlyArray<Thread.Item>) =>
  items.flatMap(({ content }) => (content._tag === "User" ? [content] : []));

const withRepository = Effect.gen(function* () {
  const env = yield* environment((yield* zone).id);
  yield* (yield* EnvironmentPrograms).print(env, ["git", "init", "-q"], {
    cwd: env.cwd,
    timeout: Duration.seconds(10),
    maxSize: 1000,
  });
  const here = yield* thread([env]);
  const repository = yield* (yield* Folders).add(here.projectId, { environmentId: env.id, path: env.cwd }, "person");
  return { env, here, repository };
});

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("keeps with a comment where its lines are, and finds what the person said of them", () =>
    Effect.gen(function* () {
      const { env, here, repository } = yield* withRepository;
      const { of } = commentOn(repository.id);
      const onFile: NewLineComment = { _tag: "File", of, path: "logo.png", comment: "too blue" };
      const items = yield* send(here.id, "", [commentOn(repository.id), onFile]);
      const position = items.find(({ content }) => content._tag === "User")?.position ?? 0;
      const place = { _tag: "Text", position } as const;
      const found = yield* (yield* Search).find({ words: "ebb" });
      const count = (yield* (yield* Search).inThread(here.id, "the ebb")).find(
        (one) => one.place.position === position,
      );
      const reference = yield* (yield* References).find({ threadId: here.id, place, words: "the ebb" });
      const beside = yield* thread([], here.projectId);
      const answer = resultOf(yield* say(beside.id, call("read_mention", { link: `loft:thread/${here.id}` })));
      const sent = sentIn(items)[0];
      const sentAt = position;
      const read = answer?.text;

      expect(sent?.lineComments).toEqual([
        { ...commentOn(repository.id), environment: env.name, repository: repository.path },
        { ...onFile, environment: env.name, repository: repository.path },
      ]);
      // The echo of the agent has them too.
      expect(found.threads.flatMap(({ hits }) => hits.map((hit) => hit.place.position))).toContain(sentAt);
      expect(count?.count).toBe(1);
      expect(reference).toMatchObject({ words: "the ebb", who: "person", path: "/lineComments/0/comment" });
      expect(read).toContain('[of "src/tides/predict.ts", 12–13]\n> is the ebb as long?');
      expect(read).toContain('[of the whole file "logo.png"]\n> too blue');
    }),
  );

  it.effect("tells of no repository of another project, and keeps no lines with a secret", () =>
    Effect.gen(function* () {
      const token = `ghp_${"a1B2".repeat(9)}`;
      const { env, repository } = yield* withRepository;
      const other = yield* thread([env]);
      const secret = commentOn(repository.id, { above: [{ old: 11, new: 11, text: `const key = "${token}";` }] });
      const outcome = sentIn(yield* send(other.id, "Look", [commentOn(repository.id), secret]))[0];
      expect(outcome?.lineComments).toMatchObject([
        { environment: null, repository: null, count: 2 },
        { lines: [], above: [], below: [], count: 2, comment: "is the ebb as long?" },
      ]);
      expect(JSON.stringify(outcome)).not.toContain(token);
    }),
  );

  it.effect("calls a new thread by what is said of the lines when there is nothing else", () =>
    Effect.gen(function* () {
      const started = yield* (yield* Threads).start("user", {
        place: { parentId: null, environmentIds: [] },
        model: ModelId.make("demo/echo"),
        effort: null,
        message: { text: "", attachmentIds: [], lineComments: [commentOn("gone")] },
      });
      const title = started.title;
      expect(title).toBe("is the ebb as long?");
    }),
  );
});
