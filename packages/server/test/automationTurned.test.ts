// @module-tag database
import { now } from "@loft/database/time";
import { AUTOMATION } from "@loft/plugin-automation/Automation";
import type { Trigger } from "@loft/plugin-automation/Automation";
import { ModelId } from "@loft/domain/Model";
import { waitForSome } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { Plugins } from "../src/plugins/Plugins.ts";
import { automate, automating, sendTo, WITH_AUTOMATIONS } from "./support/kits/automationKit.ts";
import { thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { use } from "./support/tools.ts";

const turn = (isOn: boolean) => Effect.flatMap(Plugins, (plugins) => Effect.orDie(plugins.turn(AUTOMATION, isOn)));
const make = (trigger: Trigger, secret?: string) =>
  automate({
    projectId: null,
    title: "Look",
    prompt: "What is new?",
    trigger,
    destination: { _tag: "NewProject", environmentIds: [], model: ModelId.make("demo/echo"), effort: null },
    isOn: true,
    ...(secret === undefined ? {} : { secret }),
  });

layer(LoftTest({ plugins: WITH_AUTOMATIONS }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("runs nothing and lets nobody in while it is off, and goes on where it was", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      const hooked = yield* make(
        { _tag: "Request", proof: { _tag: "Token", header: "X-Gitlab-Token" }, filters: [] },
        "s3cret",
      );
      const often = yield* make({ _tag: "Every", minutes: 60 });
      const sent = { headers: { "x-gitlab-token": "s3cret" }, body: "{}" };
      yield* turn(false);
      const off = {
        said: (yield* sendTo(hooked, sent)).said,
        tool: (yield* use(id, "list_schedules")).isError,
      };
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE plugin_automation.automations SET next_at = ${yield* now} - interval '5 hours' WHERE id = ${often.id}`;
      yield* turn(true);
      const { runs, list } = yield* automating;
      const ran = yield* waitForSome("the run that was missed")(Effect.map(runs(often.id), ([one]) => one));
      const seen = {
        off,
        ran: ran.state,
        said: (yield* sendTo(hooked, sent)).said,
        listed: (yield* list).length,
        tool: (yield* use(id, "list_schedules")).isError,
      };
      expect(seen).toEqual({
        off: { said: "Unknown", tool: true },
        ran: "Started",
        said: "Ran",
        listed: 2,
        tool: false,
      });
    }),
  );
});
