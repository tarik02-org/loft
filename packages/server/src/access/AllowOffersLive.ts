import { ask, rows, uuid } from "@loft/database/Store";
import { atomically, query } from "@loft/database/statements";
import { timeOf } from "@loft/database/time";
import { NotFound } from "@loft/domain/error";
import { Thing, wordOf } from "@loft/domain/Permission";
import type { Chain, Saying } from "@loft/domain/Permission";
import type { Sayings } from "@loft/domain/Policy";
import { ProjectId } from "@loft/domain/Project";
import { policyOfProject, savingRules } from "@loft/domain/projectRules";
import { Repeated } from "@loft/domain/Request";
import type { ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { Catalog } from "../catalog/Catalog.ts";
import { Projects } from "../projects/Projects.ts";
import { AllowOffers } from "./AllowOffers.ts";

/** So often the person allows the same by hand before they are asked whether it is always allowed. */
const OFTEN = 3;
/** Within so long. */
const LATELY = Duration.weeks(4);

const asPlaces = rows(Schema.Struct({ projectId: ProjectId, parentId: Schema.NullOr(ProjectId) }));
const asFound = rows(Schema.Struct({ repeated: Repeated }));
const encodeThing = Schema.encodeEffect(Schema.fromJsonString(Thing));

/** Whether a rule of the project around would change what holds here: a nearer place may say something else. */
const wouldHelp = (chain: Chain, places: Sayings): boolean => {
  const [thing] = chain;
  const rule: Saying = { by: { kind: "policy", name: "" }, lines: [{ thing, word: "allow" }] };
  // The last one is the project of the thread itself.
  const around = places.length - 2;
  const after = places.map((place, index) => (index === around ? [...place, rule] : place));
  return wordOf(chain, places)?.word !== "allow" && wordOf(chain, after)?.word === "allow";
};

export const makeAllowOffers = Effect.fn("makeAllowOffers")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const catalog = yield* Catalog;
  const projects = yield* Projects;

  const inInOffers = Effect.fn("AllowOffers.in")(function* (id: ThreadId) {
    const [place] = yield* sql`
      SELECT p.id::text AS "projectId", p.parent_id::text AS "parentId"
      FROM threads t JOIN projects p ON p.id = t.project_id WHERE t.id = ${uuid(id)}
    `.pipe(asPlaces, query);
    if (place === undefined) {
      return yield* new NotFound({ entity: "Thread", id });
    }
    const { projectId, parentId } = place;
    if (parentId === null) {
      return null;
    }
    const since = (yield* Clock.currentTimeMillis) - Duration.toMillis(LATELY);
    // What a program or an approver answered is not by hand. What was said for longer, or declined, was the last word
    // on it: nothing is offered then.
    const often = yield* sql`
      WITH RECURSIVE inside AS (
        SELECT ${parentId}::uuid AS id
        UNION
        SELECT p.id FROM projects p JOIN inside i ON p.parent_id = i.id WHERE p.deleted_at IS NULL
      ), said AS (
        SELECT r.repeated, r.repeated->'chain'->0 AS thing, o.answered_at, o.id,
          t.id = ${id}::uuid OR t.parent_id IS NOT DISTINCT FROM ${id}::uuid AS is_here,
          o.answer->>'_tag' = 'Approved' AND o.answer->'longer' IS NULL AS is_once
        FROM inside i JOIN threads t ON t.project_id = i.id JOIN requests o ON o.thread_id = t.id
          CROSS JOIN LATERAL jsonb_array_elements(o.ask->'asked'->'repeated') AS r (repeated)
        WHERE o.answered_at > ${timeOf(since)} AND o.answer->>'_tag' IN ('Approved', 'Declined')
          AND o.answer->'access' IS NULL AND o.answer->'approver' IS NULL
      ), last AS (
        SELECT DISTINCT ON (thing) * FROM said ORDER BY thing, answered_at DESC, id
      )
      SELECT l.repeated FROM last l
      WHERE l.is_here AND l.is_once
        AND (SELECT count(*) FROM said s WHERE s.is_once AND s.thing = l.thing) >= ${OFTEN}
        AND NOT EXISTS (SELECT 1 FROM allow_offers_answered a WHERE a.project_id = ${parentId}::uuid AND a.thing = l.thing)
      ORDER BY l.answered_at DESC, l.id
    `.pipe(asFound, query);
    if (often.length === 0) {
      return null;
    }
    const places = yield* projects.saidIn(projectId);
    const found = often.find(({ repeated: { chain } }) => wouldHelp(chain, places));
    return found === undefined ? null : { ...found.repeated, projectId: parentId };
  });

  const answer = Effect.fn("AllowOffers.answer")(
    function* (id: ProjectId, thing: Thing, keep: boolean) {
      const project = yield* projects.get(id);
      const json = yield* Effect.orDie(encodeThing(thing));
      yield* ask(sql`
        INSERT INTO allow_offers_answered (project_id, thing) VALUES (${id}, ${json}::text::jsonb) ON CONFLICT DO NOTHING
      `);
      if (!keep) {
        return;
      }
      const policies = yield* catalog.policies;
      const others = (policyOfProject(policies, project)?.lines ?? []).filter(
        (line) => !Equal.equals(line.thing, thing),
      );
      const { policy, wanted } = savingRules(policies, project, [...others, { thing, word: "allow" }]);
      if (wanted !== undefined) {
        yield* policy === undefined ? catalog.createPolicy(wanted) : catalog.updatePolicy(policy.id, wanted);
      }
    },
    atomically,
    Effect.provideService(SqlClient.SqlClient, sql),
  );

  return AllowOffers.of({ in: inInOffers, answer });
});

export const AllowOffersLive = Layer.effect(AllowOffers, makeAllowOffers());
