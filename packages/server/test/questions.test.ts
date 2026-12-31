// @module-tag database
import { waitUntil } from "@loft/domain/testing/waiting";
import type { Answer, Request } from "@loft/domain/Request";
import { ASK_TOOL } from "@loft/domain/OwnTool";
import type { Item, OutcomeItem, Thread } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { expect, layer } from "@effect/vitest";

import { answerRequest } from "../src/actions/answerRequest.ts";
import { updateProject } from "../src/actions/updateProject.ts";
import { Requests } from "../src/access/Requests.ts";
import { RequestsLive } from "../src/access/RequestsLive.ts";
import { Projects } from "../src/projects/Projects.ts";
import { nobodyOutside } from "./support/fakes/nobodyOutside.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Threads } from "../src/threads/Threads.ts";
import { attach, leftCall, outcomeIn, quiet, say, start, thread } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart, runOutside, stopServer, startAnother } from "./support/loft/loftTest.ts";
import { call, PIXEL, resultOf, texts } from "./support/plain.ts";

const DATABASE = {
  name: "Database",
  question: "Which database should it use?",
  choices: [
    { label: "PostgreSQL", means: "One more server to run", recommended: true },
    { label: "SQLite", means: "A file, for one server only" },
  ],
};
const NOTES = { name: "Notes", question: "What else should it know?" };
const ask = (more: Record<string, unknown> = {}) => call(ASK_TOOL, { questions: [DATABASE], ...more });
const ASIDE = { wait: false, otherwise: "I take PostgreSQL" };
const chose = (...chosen: ReadonlyArray<string>): Answer => ({ _tag: "Said", said: [{ chosen }] });

const requestsOf = Effect.fnUntraced(function* ({ id }: Pick<Thread, "id">) {
  return yield* (yield* Requests).ofThread(id);
});
const asked = Effect.fnUntraced(function* (of: Pick<Thread, "id">) {
  const [open] = yield* requestsOf(of).pipe(
    Effect.map((all) => all.filter(({ answer }) => answer === null)),
    waitUntil(`a question of thread ${of.id}`, (all) => all.length > 0),
  );
  return yield* Effect.fromNullishOr(open);
});
const endOf = Effect.fnUntraced(function* (of: Pick<Thread, "id">) {
  const [first] = yield* requestsOf(of).pipe(
    waitUntil(`the end of a question of thread ${of.id}`, (all) => all[0] !== undefined && all[0].answer !== null),
  );
  return first?.answer;
});
const answer = Effect.fnUntraced(function* ({ id }: Request, given: Answer) {
  yield* (yield* Requests).answer(id, given);
});
const outcomesIn = (items: ReadonlyArray<Item>): ReadonlyArray<OutcomeItem> =>
  items.flatMap(({ content }) => (content._tag === "Outcome" ? [content] : []));

// What the tool asks and tells is in `questionsAsked.test.ts`, without a server. Here is what an agent, a restart and
// another server do with it.
layer(LoftThatStops(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("waits for the person, and tells what they chose, wrote and sent with it", () =>
    onServer(
      Effect.gen(function* () {
        const created = yield* thread();
        yield* start(created.id, call(ASK_TOOL, { questions: [DATABASE, NOTES] }));
        const request = yield* asked(created);
        const file = yield* attach("sketch.png", PIXEL, "image/png");
        const said = [{ chosen: ["SQLite"] }, { chosen: [], words: "Keep it small" }];
        yield* answerRequest(request.id, { _tag: "Said", said }, { attachmentIds: [file.id] });
        const result = resultOf(yield* quiet(created.id, 0));
        const path = "sketch.png";
        expect(request.ask).toMatchObject({
          _tag: "Questions",
          isAwaited: true,
          questions: [
            {
              name: "Database",
              several: false,
              choices: [{ label: "PostgreSQL", isPreferred: true }, { label: "SQLite" }],
            },
            { name: "Notes", choices: [] },
          ],
        });
        expect(result).toMatchObject({ isError: false, byPerson: ["Keep it small"] });
        for (const word of ["Database", '"SQLite"', "Keep it small", path]) {
          expect(result?.text).toContain(word);
        }
      }),
    ),
  );

  it.effect("asks nothing twice after a restart, and takes an answer that came meanwhile", () =>
    Effect.gen(function* () {
      const { waits, aside, before } = yield* onServer(
        Effect.gen(function* () {
          const [one, other] = [yield* thread(), yield* thread()];
          yield* start(one.id, ask());
          yield* start(other.id, ask(ASIDE));
          const requests = [yield* asked(one), yield* asked(other)];
          yield* leftCall(other.id);
          return { waits: one, aside: other, before: requests };
        }),
      );
      yield* stopServer;
      yield* runOutside(
        Effect.forEach(before, (request) => answer(request, chose("SQLite")), { discard: true }).pipe(
          Effect.provide(
            Layer.provide(RequestsLive, [nobodyOutside, Layer.mock(Projects, { comeBack: () => Effect.void })]),
          ),
        ),
      );
      yield* restart();
      const seen = yield* onServer(
        Effect.gen(function* () {
          return {
            result: resultOf(yield* quiet(waits.id, 0)),
            outcome: yield* outcomeIn(aside.id),
            ids: [...(yield* requestsOf(waits)), ...(yield* requestsOf(aside))].map(({ id }) => id),
          };
        }),
      );
      expect(seen.result?.text).toContain('"SQLite"');
      expect(seen.outcome.text).toContain('"SQLite"');
      expect(seen.ids).toEqual(before.map(({ id }) => id));
    }),
  );

  it.effect("hears of an answer that another server was given", () =>
    onServer(
      Effect.gen(function* () {
        const one = yield* thread();
        yield* start(one.id, ask());
        const created = one;
        const request = yield* asked(one);
        const another = yield* startAnother();
        yield* another.run(answer(request, chose("SQLite")));
        const items = yield* quiet(created.id, 0);
        yield* another.stop;
        expect(resultOf(items)?.text).toContain('"SQLite"');
      }),
    ),
  );

  it.effect("is taken back by its agent, and then takes no answer", () =>
    onServer(
      Effect.gen(function* () {
        const created = yield* thread();
        yield* say(created.id, ask(ASIDE));
        const open = yield* asked(created);
        const items = yield* say(created.id, call("left_call", { call: "call-1", do: "stop" }));
        const end = yield* endOf(created);
        const late = yield* Effect.flip(answer(open, chose("SQLite")));
        const result = resultOf(items);
        expect(end).toEqual({ _tag: "Withdrawn", by: "agent" });
        expect(late).toMatchObject({ _tag: "Rejected", reason: "Answered" });
        expect(result?.text).toContain("is stopped");
      }),
    ),
  );
  it.effect("counts one way for both sides when an answer and a stop come at the same moment", () =>
    onServer(
      Effect.gen(function* () {
        const runner = yield* AgentRunner;
        const trial = Effect.fnUntraced(function* (more: Record<string, unknown>) {
          const created = yield* thread();
          yield* start(created.id, ask(more));
          const open = yield* asked(created);
          yield* Effect.all([Effect.exit(answer(open, chose("SQLite"))), runner.stop(created.id)], { concurrency: 2 });
          const end = yield* endOf(created);
          yield* quiet(created.id, 0);
          const items = yield* say(created.id, "and now?");
          const all = yield* (yield* Threads).itemsAfter(created.id, 0);
          const isHeard = texts([...all, ...items]).some((text) => text.includes('chose "SQLite"'));
          return { isAnswered: end?._tag === "Said", isHeard };
        });
        const seen = yield* Effect.forEach([{}, ASIDE, {}, ASIDE, {}, ASIDE], trial, { concurrency: "unbounded" });
        for (const { isAnswered, isHeard } of seen) {
          expect(isHeard).toBe(isAnswered);
        }
      }),
    ),
  );

  it.effect("takes back what no agent waits for once a person settles the project, and leaves the rest", () =>
    onServer(
      Effect.gen(function* () {
        const [waits, aside] = [yield* thread(), yield* thread()];
        yield* start(waits.id, ask());
        yield* say(aside.id, ask(ASIDE));
        yield* asked(waits);
        yield* asked(aside);
        yield* Effect.forEach([waits, aside], ({ projectId }) => updateProject(projectId, { settled: true }));
        const end = yield* endOf(aside);
        const items = yield* quiet(aside.id, 0);
        const seen = { end, isWoken: outcomesIn(items).length > 0, open: (yield* asked(waits)).answer };
        expect(seen).toEqual({ end: { _tag: "Withdrawn", by: "stop" }, isWoken: false, open: null });
      }),
    ),
  );
  it.effect("asks nothing for a subagent", () =>
    onServer(
      Effect.gen(function* () {
        const created = yield* thread();
        yield* start(created.id, `& ${ask()}`);
        yield* quiet(created.id, 1);
        expect(yield* requestsOf(created)).toEqual([]);
      }),
    ),
  );
});
