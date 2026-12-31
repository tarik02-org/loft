import { SessionId } from "@loft/domain/Auth";
import { ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { noteIn, notificationStoreTest } from "../src/notifications/NotificationStoreTest.ts";
import { HOUR, NotificationGround, notificationStoreContract } from "./support/contracts/notificationStore.ts";

const threads = new Map<ThreadId, { readonly parentId?: ThreadId }>();
const sessions = new Map<SessionId, number>();
const tables = { threads, sessions, notices: new Map(), sends: new Map() };

notificationStoreContract(
  Layer.merge(
    notificationStoreTest(tables),
    Layer.succeed(NotificationGround, {
      rested: Effect.fnUntraced(function* (more = {}) {
        const id = ThreadId.make(crypto.randomUUID());
        threads.set(id, more);
        yield* noteIn(tables, id);
        return id;
      }),
      restsAgain: (id) => noteIn(tables, id),
      session: (lasts = 1000 * HOUR) =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          const id = SessionId.make(crypto.randomUUID());
          sessions.set(id, now + lasts);
          return id;
        }),
      later: (time) => TestClock.adjust(time),
    }),
  ),
);
