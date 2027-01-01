// @module-tag database
import { LOFT } from "@loft/domain/Subscription";
import { PROVIDERS } from "@loft/domain/TurnedOff";
import type * as Thread from "@loft/domain/Thread";
import { stays, waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { Engines } from "../src/engines/Engines.ts";
import { TurnedOff } from "../src/equipment/TurnedOff.ts";
import { Subscriptions } from "../src/events/Subscriptions.ts";
import { Projects } from "../src/projects/Projects.ts";
import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { Threads } from "../src/threads/Threads.ts";
import { reaching, tellAs } from "./support/kits/outsideAccess.ts";
import { environment, say, settled, start, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { configure } from "./support/saidSettings.ts";
import { itemsOf, linkTo } from "./support/threads.ts";

/** Whether models of the demo may be used in the project of a thread. */
const turn = Effect.fnUntraced(function* ({ projectId }: Pick<Thread.Thread, "projectId">, isOn: boolean) {
  const settings = isOn ? {} : { providers: { demo: false } };
  yield* configure(projectId, { settings });
});
const lookAgain = Effect.flatMap(ThreadEvents, ({ publish }) => publish({ _tag: "Wakes" }));

layer(LoftTest({ eventQuiet: 0 }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("takes no message of a program or of another agent where its provider is turned off, and says so", () =>
    Effect.gen(function* () {
      const other = yield* thread();
      const off = yield* thread([], other.projectId);
      const who = yield* reaching([off]);
      yield* turn(off, false);
      const before = yield* itemsOf(off.id);
      const refused = yield* Effect.flip(tellAs(who, off.id, "And now?"));
      const told = resultOf(yield* say(other.id, call("tell_thread", { thread: linkTo(off.id), message: "And now?" })));
      expect(refused).toMatchObject({ _tag: "Rejected", reason: { _tag: "TurnedOff" } });
      expect(told).toMatchObject({ isError: true, text: expect.stringContaining("Models of demo are turned off") });
      expect(yield* itemsOf(off.id)).toEqual(before);
    }),
  );

  it.effect("takes no message in a zone that its provider is not for, and has no model there for anything else", () =>
    Effect.gen(function* () {
      const [sql, engines, projects] = [yield* SqlClient.SqlClient, yield* Engines, yield* Projects];
      const { id: zoneId, name } = yield* zone;
      const [inside, outside] = [yield* thread([yield* environment(zoneId)]), yield* thread()];
      const allowed = ({ projectId }: Pick<Thread.Thread, "projectId">) =>
        Effect.flatMap(projects.equipped(projectId), ({ settings }) => engines.allowed(settings));
      yield* sql`INSERT INTO provider_places (provider) VALUES ('demo')`;
      yield* sql`INSERT INTO provider_zones (provider, zone_id) VALUES ('demo', ${zoneId})`;
      yield* Effect.gen(function* () {
        const refused = yield* Effect.flip(start(inside.id, "And now?"));
        expect(refused).toMatchObject({
          reason: { _tag: "TurnedOff" },
          detail: expect.stringContaining(`n't available in the zone ${name}`),
        });
        expect(yield* allowed(inside)).toEqual([]);
        expect((yield* allowed(outside)).length).toBeGreaterThan(0);
        yield* say(outside.id, "And here?");
      }).pipe(Effect.ensuring(Effect.orDie(sql`DELETE FROM provider_places WHERE provider = 'demo'`)));
      yield* say(inside.id, "And now?");
    }),
  );

  it.effect("lets a turn come to its end where the provider is turned off for all, and takes nothing after that", () =>
    Effect.gen(function* () {
      const { set } = yield* TurnedOff;
      const { id, projectId } = yield* thread();
      yield* configure(projectId, { settings: { providers: { demo: true } } });
      const position = (yield* itemsOf(id)).at(-1)?.position ?? 0;
      yield* start(id, call("bash", { command: "sleep 1; echo ebb" }));
      yield* itemsOf(id).pipe(waitUntil("its call", (all) => all.at(-1)?.content._tag === "Assistant"));
      yield* set({ page: PROVIDERS, row: "demo" }, true);
      yield* Effect.gen(function* () {
        const items = yield* settled(id, position);
        expect(resultOf(items)?.text).toContain("ebb");
        expect(items.at(-1)?.content._tag).toBe("Assistant");
        const refused = yield* Effect.flip(start(id, "And now?"));
        expect(refused).toMatchObject({ _tag: "Rejected", reason: { _tag: "TurnedOff" } });
      }).pipe(Effect.ensuring(set({ page: PROVIDERS, row: "demo" }, false)));
      yield* say(id, "And now?");
    }),
  );

  it.effect("is not woken by what happens for as long as that is so, and hears of it after that", () =>
    Effect.gen(function* () {
      const [off, heard] = [yield* thread(), yield* thread()];
      yield* (yield* Subscriptions).subscribe(off.id, {
        server: LOFT,
        event: "thread.ended",
        arguments: { thread: linkTo(heard.id) },
        note: "Read it",
        until: { events: null, at: null },
      });
      yield* turn(off, false);
      const before = yield* itemsOf(off.id);
      yield* say(heard.id, "The tide is out");
      yield* lookAgain;
      expect(yield* itemsOf(off.id).pipe(stays((items) => items.length === before.length))).toEqual(before);
      yield* turn(off, true);
      yield* lookAgain;
      const items = yield* itemsOf(off.id).pipe(
        waitUntil(
          "the thread to hear of it",
          (all) => all.at(-1)?.content._tag === "Assistant" && all.length > before.length,
        ),
      );
      expect(items.slice(before.length).map(({ content }) => content._tag)).toEqual(["Wake", "Assistant"]);
      yield* (yield* Threads).get(off.id).pipe(waitUntil("it to rest again", ({ state }) => state === "idle"));
    }),
  );
});
