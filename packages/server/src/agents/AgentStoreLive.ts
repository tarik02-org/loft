import { inserted, rejectable } from "@loft/database/statements";
import { makeScopes, Scope, scopeColumns, scopeOf } from "@loft/database/scopes";
import { makeFitting, rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { Agent, AgentSettings, AgentUse } from "@loft/domain/Agent";
import { AgentId } from "@loft/domain/AgentId";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import * as Struct from "effect/Struct";

import { AgentStore } from "./AgentStore.ts";

const PLACES = { table: "agents", id: "id", named: "agent_zones", whose: "agent_id" };

const Row = Schema.Struct({
  ...Struct.omit(Agent.fields, ["uses", "description"]),
  ...Scope.fields,
  description: Schema.NullOr(Schema.String),
  /** A later version may know more of them. */
  uses: Schema.Array(Schema.String),
});
const asAgents = rows(Row);
const asIds = rows(Schema.Struct({ id: AgentId }));
const asLine = rows(
  Schema.Struct({
    agent: Schema.NullOr(Schema.Struct({ id: AgentId, name: Schema.String, settings: AgentSettings })),
    takes: Schema.Array(Schema.String),
    isStarted: Schema.Boolean,
    isByPerson: Schema.Boolean,
  }),
);
const encodeSettings = Schema.encodeEffect(Schema.fromJsonString(AgentSettings));
const isUse = Schema.is(AgentUse);

const agentOf = ({ projectId, zones, description, uses, ...agent }: typeof Row.Type): Agent => ({
  ...agent,
  ...scopeOf({ projectId, zones }),
  ...(description === null ? {} : { description }),
  uses: uses.filter(isUse),
});

const agentRows = (sql: SqlClient.SqlClient, condition: Statement.Fragment) => sql`
  SELECT id::text, name, description, uses, settings, ${scopeColumns(sql, PLACES)}
  FROM agents WHERE ${condition} ORDER BY lower(name), id
`;

export const storedAgents = Effect.flatMap(SqlClient.SqlClient, (sql) => agentRows(sql, sql`true`).pipe(asAgents));

export const makeAgentStore = Effect.fn("makeAgentStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting)("agents", Row);
  const { checkName, saveZones } = yield* makeScopes(PLACES, {
    named: sql`removed_at IS NULL`,
    taken: "An agent with this name is already available there.",
  });

  const write = <A, E>(effect: Effect.Effect<A, E>) => effect.pipe(sql.withTransaction, rejectable);

  const list = Effect.map(agentRows(sql, sql`removed_at IS NULL`).pipe(fitting), (found) => found.map(agentOf));
  const get = Effect.fn("AgentStore.get")(function* (id: AgentId) {
    const [found] = yield* agentRows(sql, sql`id = ${uuid(id)} AND removed_at IS NULL`).pipe(asAgents);
    return found && agentOf(found);
  });

  const over: AgentStore["Service"]["over"] = Effect.fn("AgentStore.over")(function* (id) {
    const threads = yield* sql`
      WITH RECURSIVE line AS (
        SELECT t.id, t.parent_id, t.started_by, t.agent_id, t.agent_by_person, t.agent_takes, 0 AS far
        FROM threads t WHERE t.id = ${uuid(id)}
        UNION ALL
        SELECT t.id, t.parent_id, t.started_by, t.agent_id, t.agent_by_person, t.agent_takes, line.far + 1
        FROM threads t JOIN line ON t.id = line.parent_id
      )
      SELECT CASE WHEN a.id IS NOT NULL
          THEN json_build_object('id', a.id, 'name', a.name, 'settings', a.settings) END AS agent,
        agent_takes AS takes, started_by IS NOT NULL AS "isStarted", agent_by_person AS "isByPerson"
      FROM line LEFT JOIN agents a ON a.id = line.agent_id ORDER BY far
    `.pipe(asLine);
    const top = threads.at(-1);
    return {
      line: threads.flatMap(({ agent }) => (agent === null ? [] : [agent])),
      isOwn: threads[0] !== undefined && threads[0].agent !== null,
      takes: threads.find(({ agent }) => agent !== null)?.takes ?? [],
      first: top?.agent?.id,
      isWithinPlaces: top === undefined || top.agent === null || (top.isStarted && !top.isByPerson),
    };
  });

  const add: AgentStore["Service"]["add"] = Effect.fn("AgentStore.add")(function* (input, newId) {
    const { projectId = null, name, description = null } = input;
    yield* checkName(input);
    const settings = yield* Effect.orDie(encodeSettings(input.settings));
    const { id } = yield* sql`
      INSERT INTO agents (id, project_id, name, description, uses, settings) VALUES (
        ${newId ?? sql`DEFAULT`}, ${projectId}, ${name}, ${description}, ${input.uses}::text[], ${settings}::text::jsonb
      ) RETURNING id::text
    `.pipe(asIds, inserted);
    yield* saveZones(id, input);
    return id;
  }, write);

  const change: AgentStore["Service"]["change"] = Effect.fn("AgentStore.change")(function* (id, input) {
    const { projectId = null, name, description = null } = input;
    yield* checkName(input, id);
    const settings = yield* Effect.orDie(encodeSettings(input.settings));
    // What a later version has written there stays.
    const changed = yield* sql`
      UPDATE agents SET project_id = ${projectId}, name = ${name}, description = ${description}, uses = ${input.uses}::text[],
        settings = (settings - ${Object.keys(AgentSettings.fields)}::text[]) || ${settings}::text::jsonb
      WHERE id = ${uuid(id)} AND removed_at IS NULL RETURNING id::text
    `.pipe(asIds);
    if (changed.length === 0) {
      return false;
    }
    yield* saveZones(id, input);
    return true;
  }, write);

  const remove: AgentStore["Service"]["remove"] = Effect.fn("AgentStore.remove")(function* (id) {
    yield* sql`UPDATE agents SET removed_at = coalesce(removed_at, ${yield* now}) WHERE id = ${uuid(id)}`;
  });

  return AgentStore.of({ list, get, over, add, change, remove });
});

export const AgentStoreLive = Layer.effect(AgentStore, makeAgentStore());
