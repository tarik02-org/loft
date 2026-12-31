// @module-tag database
import { modelIdOf } from "@loft/domain/Model";
import type { ProjectId } from "@loft/domain/Project";
import { ProviderName } from "@loft/domain/Provider";
import type { ThreadId } from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import { TitleRpcs } from "@loft/plugin-titles/TitleRpcs";
import { titlesPlugin } from "@loft/plugin-titles/server/plugin";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { KEY, serveModelApis, TITLE } from "./support/fakes/modelApis.ts";
import { forFile } from "./support/forFile.ts";
import { cookieOf, makeMachine, PASSWORD } from "./support/loft/apiServer.ts";
import { askPlugin } from "./support/loft/openPage.ts";

// "Regenerate title", from the page's request to what the model gets to see.

const machine = await forFile(makeMachine);
const server = await forFile(machine.start({}, { plugins: [titlesPlugin] }));
const headers = await forFile(
  Effect.map(
    server.request("POST /api/auth/setup", { body: { secret: server.setupSecret() ?? "", password: PASSWORD } }),
    (answered) => ({ cookie: cookieOf(answered) }),
  ),
);
const loft = await forFile(server.loft(headers));

const FIRST = "when is it high at the pier";
const own = (input: number) => ({
  window: 200_000,
  price: { input, output: input, cacheRead: input, cacheWrite: input },
});
const message = (text: string) => ({ text, attachmentIds: [] });
const titleOf = (id: ThreadId) =>
  Effect.map(
    machine.sql((sql) => sql<{ title: string }>`SELECT title FROM threads WHERE id = ${id}`),
    ([thread]) => thread?.title,
  );
const nameOf = (id: ProjectId) =>
  Effect.map(
    machine.sql((sql) => sql<{ name: string }>`SELECT name FROM projects WHERE id = ${id}`),
    ([project]) => project?.name,
  );
const rests = (id: ThreadId, turns: number) =>
  machine.sql((sql) =>
    sql`
      SELECT 1 FROM threads t WHERE t.id = ${id} AND t.state <> 'running' AND ${turns} = (
        SELECT count(*) FROM turns o JOIN branches b ON b.id = o.branch_id WHERE b.thread_id = t.id AND o.ended_at IS NOT NULL
      )
    `.pipe(waitUntil(`the end of turn ${turns}`, (rows) => rows.length > 0)),
  );

it.live("finds a title by the first message and the last ones, over one that a person gave, and takes it back", () =>
  Effect.gen(function* () {
    const apis = yield* serveModelApis;
    apis.models = ["claude-dear", "claude-cheap"];
    const name = ProviderName.make("stand-in");
    const key = { _tag: "New", value: KEY } as const;
    yield* loft["providers.save"]({ name, baseUrl: apis.url, protocol: null, key, headers: [], offersAll: true });
    yield* loft["providers.saveModels"]({
      name,
      models: [
        { id: "claude-dear", own: own(50) },
        { id: "claude-cheap", own: own(1) },
      ],
    });
    const { id, projectId } = yield* loft["threads.start"]({
      place: { parentId: null, environmentIds: [] },
      model: modelIdOf(name, "claude-dear"),
      effort: null,
      message: message(FIRST),
    });
    yield* titleOf(id).pipe(waitUntil("a title", (title) => title === TITLE));
    // Nobody has named the project, so it is called as its thread.
    expect(yield* nameOf(projectId)).toBe(TITLE);
    yield* loft["threads.update"]({ threadId: id, title: "Mine" });
    yield* rests(id, 1);
    yield* loft["threads.send"]({ threadId: id, message: message("and at the other one") });
    yield* rests(id, 2);
    // Nobody asks for one again by themselves.
    expect(yield* titleOf(id)).toBe("Mine");
    expect(apis.asked).toHaveLength(3);

    const titles = yield* askPlugin(server.host, headers, "titles", TitleRpcs);
    expect(yield* titles.regenerate({ threadId: id })).toEqual({ was: "Mine", is: TITLE });
    expect(yield* titleOf(id)).toBe(TITLE);
    const { model, text = "" } = apis.asked.at(-1) ?? {};
    expect(model).toBe("claude-cheap");
    expect(text).toContain(
      `First message:\n> ${FIRST}\n\nThe agent:\n> Yes.\n\nThe person:\n> and at the other one\n\nThe agent:\n> Yes.`,
    );

    expect(yield* nameOf(projectId)).toBe(TITLE);

    yield* titles.retitle({ threadId: id, was: TITLE, is: "Mine" });
    expect([yield* titleOf(id), yield* nameOf(projectId)]).toEqual(["Mine", "Mine"]);
  }).pipe(Effect.scoped),
);
