// @module-tag database
import { ModelId } from "@loft/domain/Model";
import { SessionId } from "@loft/domain/Auth";
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { waitUntil } from "@loft/domain/testing/waiting";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Notifications } from "../src/notifications/Notifications.ts";
import { Threads } from "../src/threads/Threads.ts";
import { startPushService } from "./support/fakes/pushService.ts";
import { LoftTest, startAnother } from "./support/loft/loftTest.ts";

const asSessions = rows(Schema.Struct({ id: SessionId }));

// What is told, when and how often is in `notificationsSent.test.ts`, without a server. That an agent's answer is noted by
// the database, heard of by the server and sent from there is only seen with all of them.
const options = { notifications: { grace: "50 millis", privateHosts: ["127.0.0.1"] } } as const;
layer(LoftTest(options), {
  excludeTestServices: true,
  timeout: "1 minute",
})("notifications", (it) => {
  it.effect("reach a phone once when another server runs the agent", () =>
    Effect.gen(function* () {
      const time = yield* now;
      const [sql, notifications, service] = [yield* SqlClient.SqlClient, yield* Notifications, yield* startPushService];
      const { id: sessionId } = yield* sql`
        INSERT INTO sessions (hash, address, user_agent, expires_at, created_at, seen_at)
        VALUES ('phone', '127.0.0.1', 'phone', ${yield* now} + interval '1 day', ${time}, ${time}) RETURNING id::text
      `.pipe(asSessions, inserted, query);
      const address = service.addressOf("phone");
      yield* notifications.add({
        address,
        userAgent: "phone",
        origin: "https://loft.example",
        sessionId,
        isNew: true,
      });
      const other = yield* startAnother(options);
      const id = yield* other.run(
        Effect.gen(function* () {
          const thread = yield* (yield* Threads).start("user", {
            place: { parentId: null, environmentIds: [] },
            model: ModelId.make("demo/echo"),
            effort: null,
            message: { text: "How is the tide?", attachmentIds: [] },
          });
          yield* (yield* AgentRunner).wake(thread.id);
          return thread.id;
        }),
      );
      const received = yield* Effect.sync(() => service.received).pipe(
        waitUntil("a notification", (all) => all.length > 0),
      );
      expect(received).toMatchObject([{ to: "phone", message: { tag: id, body: "Finished" } }]);
    }),
  );
});
