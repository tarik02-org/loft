// @module-tag database
import { ModelId } from "@loft/domain/Model";
import type { Settings } from "@loft/domain/Settings";
import { ROLE_PURPOSES } from "@loft/domain/SubagentRole";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { Contexts } from "../src/context/Contexts.ts";
import { profile, provide } from "./support/kits/modelKit.ts";
import { say, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { childrenOf, projectIn } from "./support/threads.ts";

/** What the agents here work with. */
const OWN = ModelId.make("demo/echo");
const SMALL = ModelId.make("demo/small");

/** An agent in a project that says this. */
const place = Effect.fnUntraced(function* (settings: Settings) {
  const project = yield* projectIn((yield* zone).id, { settings });
  const asker = yield* thread([], project.id);
  const delegate = Effect.fnUntraced(function* (title: string, more: Readonly<Record<string, unknown>>) {
    const result = resultOf(yield* say(asker.id, call("delegate", { title, task: "hello", ...more })));
    const child = (yield* childrenOf(asker.id)).find((one) => one.title === title);
    return { child, text: result?.text ?? "" };
  });
  return { asker, delegate };
});

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("tells agents of the roles that have a model, in the words of the person, and of none where none has", () =>
    Effect.gen(function* () {
      /** All tools that an agent is given there. */
      const told = Effect.fnUntraced(function* (settings: Settings) {
        const { asker } = yield* place(settings);
        return yield* (yield* Contexts).text({ threadId: asker.id, place: "tools", id: "loft" });
      });
      const plain = yield* told({});
      expect(plain).toContain("self-contained task");
      const described = (tools: string) => JSON.parse(tools).find((tool: { name: string }) => tool.name === "delegate");
      expect(described(plain).parameters.properties).toHaveProperty("task");
      expect(described(plain).parameters.properties).not.toHaveProperty("role");
      expect(yield* told({ roles: { hard: { purpose: "Puzzles" } } })).toBe(plain);

      const some = yield* told({
        roles: { quick: { model: SMALL, purpose: "Counting boats" }, review: { model: SMALL } },
      });
      expect(some).toContain("`quick`: Counting boats; `review`: ");
      expect(some).toContain(ROLE_PURPOSES.review);
      expect(some).not.toContain("`hard`");
    }),
  );

  it.effect("gives a subagent the model and the effort of its role, unless its agent asks for others", () =>
    Effect.gen(function* () {
      const { model } = yield* provide({ "claude-haiku-5-6": {}, "gpt-6": {} });
      const [haiku, gpt] = [model("claude-haiku-5-6"), model("gpt-6")];
      const { delegate } = yield* place({
        subagentModel: SMALL,
        roles: { quick: { model: haiku, effort: "low" }, hard: { model: gpt } },
      });
      expect((yield* delegate("quick", { role: "quick" })).child).toMatchObject({
        role: "quick",
        model: haiku,
        effort: "low",
      });
      expect((yield* delegate("harder", { role: "quick", effort: "high" })).child).toMatchObject({
        role: "quick",
        model: haiku,
        effort: "high",
      });
      const { child: usual } = yield* delegate("usual", {});
      expect([usual?.model, usual?.role]).toEqual([SMALL, undefined]);
      const { child: asked } = yield* delegate("asked", { role: "quick", model: gpt });
      expect([asked?.model, asked?.effort, asked?.role]).toEqual([gpt, null, undefined]);
    }),
  );

  it.effect("goes on with the usual model where that of the role may not be used", () =>
    Effect.gen(function* () {
      const { name, model } = yield* provide({ "gpt-6": {} });
      const { delegate } = yield* place({
        subagentModel: SMALL,
        roles: { hard: { model: model("gpt-6") } },
        providers: { [name]: false },
      });
      const { child } = yield* delegate("hard", { role: "hard" });
      expect([child?.model, child?.role]).toEqual([SMALL, undefined]);
    }),
  );

  it.effect("has work reviewed by a model of another vendor, and says so to the agent where there is none", () =>
    Effect.gen(function* () {
      const { name, model } = yield* provide({ "gpt-6": {} });
      const { id } = yield* profile({ model: OWN, targets: [model("gpt-6")] });
      const settings: Settings = {
        failover: { allowHarnessSwitch: true },
        roles: { review: { model: { profile: id } }, quick: { model: { profile: id } } },
      };
      const both = yield* place(settings);
      const other = yield* both.delegate("other", { role: "review" });
      expect(other.child).toMatchObject({ role: "review", model: model("gpt-6"), profile: { id } });
      expect(other.text).not.toContain("vendor");
      // A profile has an effort of its own, also where a role names it.
      const more = yield* both.delegate("more", { role: "quick", effort: "high" });
      expect(more.child).toBeUndefined();
      expect(more.text).toContain("effort of its own");
      const { child: quick } = yield* both.delegate("quick", { role: "quick" });
      expect(quick).toMatchObject({ role: "quick", model: OWN });

      const alone = yield* place({ ...settings, providers: { [name]: false } });
      const same = yield* alone.delegate("same", { role: "review" });
      expect(same.child).toMatchObject({ role: "review", model: OWN });
      expect(same.text).toContain("No model of another vendor");

      // Also where nothing of the role may be used, and it works as its agent does.
      const none = yield* place({ roles: { review: { model: model("gpt-6") } }, providers: { [name]: false } });
      const own = yield* none.delegate("own", { role: "review" });
      expect([own.child?.model, own.child?.role]).toEqual([OWN, undefined]);
      expect(own.text).toContain("No model of another vendor");
    }),
  );
});
