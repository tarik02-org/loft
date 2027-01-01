// @module-tag database
import type { EnvironmentId } from "@loft/domain/Environment";
import { ModelId } from "@loft/domain/Model";
import { waitUntil } from "@loft/domain/testing/waiting";
import { NO_ZONE } from "@loft/domain/Zones";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { expect, it } from "@effect/vitest";

import type { Server } from "./support/loft/apiServer.ts";
import { cookieOf, makeMachine, PASSWORD } from "./support/loft/apiServer.ts";
import { WITH_LOCAL } from "./support/loft/local.ts";

const signedUp = Effect.fnUntraced(function* (server: Server) {
  const setup = yield* server.request("POST /api/auth/setup", {
    body: { secret: server.setupSecret(), password: PASSWORD },
  });
  return { cookie: cookieOf(setup) };
});
const LOCAL = { target: { _tag: "Local" }, zones: NO_ZONE } as const;

it.live("has none on its own machine, and runs nothing in one from before, unless it is deployed so", () =>
  Effect.gen(function* () {
    const machine = yield* makeMachine;
    const server = yield* machine.start();
    const loft = yield* server.loft(yield* signedUp(server));
    const before = yield* loft["environments.list"]();
    const refused = yield* Effect.flip(loft["environments.create"]({ ...LOCAL, name: "here" }));
    const [row] = yield* machine.sql(
      (sql) => sql<{ id: EnvironmentId }>`
        INSERT INTO environments (name, target) VALUES ('old', '{"_tag":"Local"}') RETURNING id::text
      `,
    );
    const { id: environmentId } = yield* Effect.fromNullishOr(row);
    // In a zone, or no thread could have it.
    yield* machine.sql((sql) => sql`INSERT INTO environment_zones SELECT ${environmentId}::text::uuid, id FROM zones`);
    const looked = yield* Effect.flip(loft["environments.status"]({ environmentId }));
    const marker = `/tmp/loft-local-${crypto.randomUUID()}`;
    const { id } = yield* loft["threads.start"]({
      place: { parentId: null, environmentIds: [environmentId] },
      model: ModelId.make("demo/echo"),
      effort: null,
      message: { text: `! bash ${JSON.stringify({ command: `touch ${marker}` })}`, attachmentIds: [] },
    });
    yield* loft["threads.some"]({ threadIds: [id] }).pipe(
      waitUntil("the agent to be done", ([thread]) => thread?.state === "idle"),
    );
    const hasRun = yield* Effect.provide(
      Effect.flatMap(FileSystem.FileSystem, (fs) => fs.exists(marker)),
      NodeServices.layer,
    );
    const listed = yield* loft["environments.list"]();
    yield* loft["environments.remove"]({ environmentId });

    expect(before).toEqual([]);
    expect(refused).toMatchObject({ _tag: "Rejected", reason: { _tag: "Invalid" } });
    expect(looked).toMatchObject({ _tag: "EnvironmentUnavailable", reason: { _tag: "TurnedOff" } });
    expect(hasRun).toBe(false);
    expect(listed).toMatchObject([{ name: "old", isTurnedOff: true }]);
    expect(yield* loft["environments.list"]()).toEqual([]);
  }),
);

it.live("has one on its own machine where it is deployed so, which can be changed but neither added nor removed", () =>
  Effect.gen(function* () {
    const machine = yield* makeMachine;
    const first = yield* machine.start(WITH_LOCAL);
    const headers = yield* signedUp(first);
    const loft = yield* first.loft(headers);
    const [zone] = yield* loft["zones.list"]();
    const [made, ...others] = yield* loft["environments.list"]();
    const { id: environmentId } = yield* Effect.fromNullishOr(made);
    const second = yield* Effect.flip(loft["environments.create"]({ ...LOCAL, name: "here" }));
    const moved = yield* Effect.flip(
      loft["environments.update"]({
        environmentId,
        name: "local",
        target: { _tag: "Ssh", host: "nimbus" },
        zones: NO_ZONE,
      }),
    );
    const kept = yield* Effect.flip(loft["environments.remove"]({ environmentId }));
    const looked = yield* loft["environments.status"]({ environmentId });
    yield* loft["environments.update"]({ ...LOCAL, environmentId, name: "here", folder: "/tmp" });
    yield* first.stop;
    // The next one takes what is there, whatever it is called by now.
    const again = yield* (yield* machine.start(WITH_LOCAL)).loft(headers);
    const after = yield* again["environments.list"]();

    expect(made).toMatchObject({
      name: "local",
      target: { _tag: "Local" },
      zones: { _tag: "Only", zoneIds: [zone?.id] },
    });
    expect(made).not.toHaveProperty("isTurnedOff");
    expect(others).toEqual([]);
    for (const error of [second, moved, kept]) {
      expect(error).toMatchObject({ _tag: "Rejected", reason: { _tag: "Invalid" } });
    }
    expect(looked.home).not.toBe("");
    expect(after).toEqual([{ ...LOCAL, id: environmentId, name: "here", folder: "/tmp" }]);
  }),
);
