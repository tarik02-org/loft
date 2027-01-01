// @module-tag database
import { ModelId } from "@loft/domain/Model";
import { EngineId } from "@loft/domain/Engine";
import { InstanceRef } from "@loft/domain/Equipment";
import type { Level } from "@loft/domain/Equipment";
import type { Chosen } from "@loft/domain/Profile";
import { SkillName } from "@loft/domain/Skill";
import type { ThreadId } from "@loft/domain/Thread";
import { makeSimpleEngine } from "@loft/engine/testing/SimpleEngine";
import { Engines } from "@loft/plugin/server/Engines";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Contexts } from "../src/context/Contexts.ts";
import { Equipment } from "../src/equipment/Equipment.ts";
import { Skills } from "../src/skills/Skills.ts";
import { Threads } from "../src/threads/Threads.ts";
import { quiet, say, settled } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, texts } from "./support/plain.ts";
import { childrenOf, projectIn } from "./support/threads.ts";

const simplePlugin = ServerPlugin.make({
  id: "simple",
  name: "Simple",
  description: "",
  layer: Engines.addMade(Effect.succeed(makeSimpleEngine({ id: "simple", store: new Map() }))),
});

interface On {
  readonly model: Chosen;
  readonly engine?: EngineId;
}
const PI: On = { model: ModelId.make("demo/echo") };
/** Their models answer `?` with all that they were told. */
const ENGINES: ReadonlyArray<On> = [PI, { model: ModelId.make("simple/echo"), engine: EngineId.make("simple") }];

let made = 0;
/** A skill of its own for a test. */
const skill = Effect.fnUntraced(function* (instructions: string) {
  made += 1;
  const name = SkillName.make(`task-${made}`);
  yield* (yield* Skills).write({ name, description: `Does task ${made}.`, instructions });
  return name;
});
const link = (name: string) => `[$${name}](loft:skill/${name})`;
/** A thread where skills are so usual. */
const talking = Effect.fnUntraced(function* (level: Level, on: On = PI) {
  const project = yield* projectIn(null, { name: "project", settings: { equipment: { "skill/*": level } } });
  const created = yield* (yield* Threads).start("user", {
    place: { projectId: project.id },
    effort: null,
    message: { text: "hello", attachmentIds: [] },
    ...on,
  });
  yield* (yield* AgentRunner).wake(created.id);
  yield* settled(created.id, 0);
  return created;
});
const known = Effect.fnUntraced(function* (id: ThreadId) {
  const said = (yield* say(id, "?")).filter(({ content }) => content._tag === "Assistant");
  return texts(said).at(-1) ?? "";
});
const timesIn = (text: string, part: string) => text.split(part).length - 1;

layer(LoftTest({ plugins: [simplePlugin] }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect.each(ENGINES)("gives the agent what a called skill says with the message, once, on $model", (engine) =>
    Effect.gen(function* () {
      const [one, other] = [yield* skill("Count to three."), yield* skill("Then sing.")];
      const { id } = yield* talking("demand", engine);
      yield* say(id, `Please ${link(one)} and ${link(other)} now, and ${link(one)} again`);
      const first = yield* known(id);
      yield* say(id, `Once more ${link(one)}`);
      const second = yield* known(id);
      const skills = yield* Skills;
      const { current } = (yield* skills.list).find(({ name }) => name === one) ?? {};
      yield* skills.edit(one, {
        digest: current?.digest ?? "",
        changes: [{ path: "SKILL.md", text: `---\nname: ${one}\ndescription: Does it.\n---\n\nCount to ten.` }],
      });
      yield* say(id, `And now ${link(one)}`);
      const { parts } = yield* (yield* Contexts).thread(id);
      const seen = { one, other, first, second, third: yield* known(id), parts };

      const { third } = seen;
      expect([timesIn(first, "Count to three."), timesIn(first, "Then sing.")]).toEqual([1, 1]);
      // Behind the words that call them.
      expect(first).toContain("Please");
      expect(first.indexOf("Please")).toBeLessThan(first.indexOf("Count to three."));
      expect(first).toContain(`/skills/${one}`);
      // It came in with the message, and that is not told again.
      expect(first).not.toContain(`The skill ${one} is here`);
      expect(timesIn(second, "Count to three.")).toBe(1);
      expect(second).toContain(`You have the instructions of the skill ${one} from before`);
      expect([timesIn(third, "Count to three."), timesIn(third, "Count to ten.")]).toEqual([1, 1]);
      expect(third).not.toContain("Not so any more");
      expect(seen.parts.flatMap(({ place, title }) => (place === "message" ? [title] : [])).toSorted()).toEqual(
        [`Skill: ${one}`, `Skill: ${seen.other}`].toSorted(),
      );
    }),
  );

  it.effect("gives a subagent the skills that its task calls, and has it bring in one that is not there", () =>
    Effect.gen(function* () {
      const [here, away] = [yield* skill("Only here."), yield* skill("Not yet.")];
      const { id, projectId } = yield* talking("demand");
      yield* (yield* Equipment).bring(projectId, InstanceRef.make(`skill/${here}`), "person");
      // What a person writes brings skills in, and this is an agent's.
      const task = call("delegate", { title: "does it", task: `Do ${link(here)} and ${link(away)}` });
      yield* (yield* Threads).enqueue(id, { source: "agent", text: task, sender: { threadId: id } });
      yield* (yield* AgentRunner).wake(id);
      yield* quiet(id, 1);
      const [child] = yield* childrenOf(id);
      const seen = { away, told: child === undefined ? "" : yield* known(child.id) };
      expect(seen.told).toContain("Only here.");
      expect(seen.told).toContain(`Bring it in with \`equip\`, as \`skill/${seen.away}\``);
      expect(seen.told).not.toContain("Not yet.");
    }),
  );
});
