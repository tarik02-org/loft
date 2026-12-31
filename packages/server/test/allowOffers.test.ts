// @module-tag database
import { timeOf } from "@loft/database/time";
import { query } from "@loft/database/statements";
import { PluginActionKind } from "@loft/domain/Access";
import { chainOf } from "@loft/domain/Permission";
import type { Line } from "@loft/domain/Permission";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { AllowOffers } from "../src/access/AllowOffers.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { Projects } from "../src/projects/Projects.ts";
import { unasked } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { ofOwn, ofTool, projectSays } from "./support/policies.ts";
import { projectIn } from "./support/threads.ts";

const TESTS = { kind: PluginActionKind.make("coding.run-workflow"), target: "acme/app:tests.yml" };
const RUN = { ...TESTS, chain: chainOf(TESTS, { tool: "repos/run_workflow", category: "dangerous" }) };
const [thing] = RUN.chain;
const YES = { _tag: "Approved" };
const LONGER = { things: [thing], place: { _tag: "Thread" }, lasting: { _tag: "Good" } };

/** `Loft` with three projects inside, each with a thread, and the word of the person there. */
const inside = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { id: parentId } = yield* projectIn(null, { name: `in ${crypto.randomUUID()}` });
  const threads = yield* Effect.forEach([1, 2, 3], () => unasked([], parentId));
  const [first, second, third] = threads.map(({ id }) => id);
  if (first === undefined || second === undefined || third === undefined) {
    return yield* Effect.die(new Error("There are three"));
  }
  /** What was answered in a thread, each a little later than the one before. */
  let later = 0;
  const answer = Effect.fnUntraced(function* (threadId: ThreadId, said: object = YES, ago: Duration.Input = 0) {
    const time = timeOf((yield* Clock.currentTimeMillis) - Duration.toMillis(ago) + (later += 1));
    const ask = {
      _tag: "Approval",
      action: { ...TESTS, detail: "" },
      asked: { by: [], lines: [], steps: [], repeated: [RUN] },
    };
    yield* query(sql`
      INSERT INTO requests (thread_id, call_id, key, ask, answer, created_at, answered_at) VALUES (
        ${threadId}, ${crypto.randomUUID()}, 'access', ${JSON.stringify(ask)}::text::jsonb,
        ${JSON.stringify(said)}::text::jsonb, ${time}, ${time}
      )
    `);
  });
  const offers = yield* AllowOffers;
  return { parentId, first, second, third, answer, offered: offers.in, say: offers.answer };
});
const rulesOf = (id: ProjectId): Effect.Effect<ReadonlyArray<Line>, never, Catalog> =>
  Effect.gen(function* () {
    const all = yield* (yield* Catalog).policies;
    return all.flatMap(({ holds, lines }) =>
      holds.some((one) => one._tag === "Project" && one.projectId === id) ? lines : [],
    );
  });

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("offer in the thread of the third yes to always allow it around, and nowhere else", () =>
    Effect.gen(function* () {
      const { parentId, first, second, third, answer, offered } = yield* inside;
      yield* answer(first);
      yield* answer(second);
      expect(yield* offered(second)).toBeNull();
      yield* answer(third);
      expect(yield* offered(third)).toEqual({ ...RUN, projectId: parentId });
      expect([yield* offered(first), yield* offered(second)]).toEqual([null, null]);
    }),
  );

  it.effect("count no yes of an approver or a program, none for longer, and none of long ago", () =>
    Effect.gen(function* () {
      const { first, second, third, answer, offered } = yield* inside;
      yield* answer(first, YES, "40 days");
      yield* answer(first, { ...YES, approver: { name: "Small model", reason: "you asked" } });
      yield* answer(first, { ...YES, access: "Watchtower" });
      yield* answer(second);
      yield* answer(third);
      expect(yield* offered(third)).toBeNull();
      yield* answer(third);
      expect(yield* offered(third)).not.toBeNull();
      // The last word on it is another one then.
      yield* answer(third, { ...YES, longer: LONGER });
      expect(yield* offered(third)).toBeNull();
      yield* answer(third, { _tag: "Declined" });
      expect(yield* offered(third)).toBeNull();
    }),
  );

  it.effect("put it among the rules of the project with a yes, beside what is there", () =>
    Effect.gen(function* () {
      const { parentId, third, answer, offered, say } = yield* inside;
      yield* projectSays(parentId, ofOwn("projects", "allow"));
      yield* Effect.replicateEffect(answer(third), 3);
      yield* say(parentId, thing, true);
      yield* say(parentId, thing, true);
      expect(yield* rulesOf(parentId)).toEqual([ofOwn("projects", "allow"), { thing, word: "allow" }]);
      expect(yield* offered(third)).toBeNull();
      // Whoever takes the rule away has decided it.
      yield* projectSays(parentId);
      yield* answer(third);
      expect(yield* offered(third)).toBeNull();
    }),
  );

  it.effect("make a policy with the name of the project where it has none, and ask no more after a no", () =>
    Effect.gen(function* () {
      const [one, other] = [yield* inside, yield* inside];
      yield* one.say(one.parentId, thing, true);
      const { name } = yield* (yield* Projects).get(one.parentId);
      expect((yield* (yield* Catalog).policies).find((policy) => policy.name === name)).toMatchObject({
        lines: [{ thing, word: "allow" }],
        holds: [{ _tag: "Project", projectId: one.parentId }],
      });
      yield* Effect.replicateEffect(other.answer(other.third), 3);
      yield* other.say(other.parentId, thing, false);
      expect(yield* other.offered(other.third)).toBeNull();
      expect(yield* rulesOf(other.parentId)).toEqual([]);
    }),
  );

  it.effect("offer nothing that a rule there would not change, and nothing that is allowed by now", () =>
    Effect.gen(function* () {
      const { parentId, third, answer, offered } = yield* inside;
      const projects = yield* Projects;
      yield* Effect.replicateEffect(answer(third), 3);
      const all = (yield* projects.list).filter((project) => project.parentId === parentId);
      yield* Effect.forEach(all, ({ id }) => projectSays(id, ofTool("repos/run_workflow", "ask")));
      expect(yield* offered(third)).toBeNull();
      yield* Effect.forEach(all, ({ id }) => projectSays(id));
      expect(yield* offered(third)).not.toBeNull();
      yield* projectSays(parentId, ofTool("repos/run_workflow", "allow"));
      expect(yield* offered(third)).toBeNull();
    }),
  );
});
