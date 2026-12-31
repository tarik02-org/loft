import { refOf, SKILL } from "@loft/domain/Equipment";
import type { InstanceRef } from "@loft/domain/Equipment";
import type { Placed } from "@loft/domain/Instance";
import { ProjectId } from "@loft/domain/Project";
import { SkillName } from "@loft/domain/Skill";
import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { makeCalledSkills } from "../src/agent/calledSkills.ts";
import { Contexts } from "../src/context/Contexts.ts";
import { Equipment } from "../src/equipment/Equipment.ts";
import { Skills } from "../src/skills/Skills.ts";
import { makeSkillsHere } from "./support/kits/skillsHere.ts";
import { makeToldHere } from "./support/kits/toldHere.ts";

const projectId = ProjectId.make("a-project");
const link = (name: string) => `[$${name}](loft:skill/${name})`;

/** An agent, and what goes to it behind messages that call skills. `standings` says how those are that it has not. */
const makeCallingHere = Effect.gen(function* () {
  const [told, here] = [yield* makeToldHere, yield* makeSkillsHere()];
  const standings = new Map<InstanceRef, Placed["standing"]>();
  const { id, sessionId } = yield* told.begin;
  const equipment = yield* Layer.build(
    Layer.mock(Equipment, {
      of: () =>
        Effect.map(here.instances, (all) =>
          all.flatMap((instance) => {
            const standing = standings.get(instance.ref);
            return standing === undefined ? [] : [{ instance, standing, level: "demand" as const }];
          }),
        ),
    }),
  );
  const context = Context.add(Context.add(equipment, Contexts, told.contexts), Skills, here.skills);
  const called = yield* Effect.provideContext(makeCalledSkills({ id, projectId, sessionId }), context);
  return {
    ...told,
    ...here,
    id,
    standings,
    /** What it gets behind a message, which it has then. */
    hears: Effect.fnUntraced(function* (message: string) {
      const found = yield* called(message);
      yield* told.adds(id, { kind: "User" });
      yield* found?.told ?? Effect.void;
      yield* told.adds(id, { kind: "Assistant", sessionId });
      return { text: found?.text ?? "", refs: found?.refs ?? [] };
    }),
  };
});
const timesIn = (text: string, part: string) => text.split(part).length - 1;

it.effect("gives what a called skill says once, and anew when it has changed", () =>
  Effect.gen(function* () {
    const { skills, write, say, find, hears, parts, id } = yield* makeCallingHere;
    yield* write("count", "Count to three.");
    yield* write("sing", "Then sing.");
    yield* say(projectId, ["count", "on"], ["sing", "on"]);
    const nothing = yield* hears("Just so");
    const first = yield* hears(`Please ${link("count")} and ${link("sing")} now, and ${link("count")} again`);
    const second = yield* hears(`Once more ${link("count")}`);
    const before = yield* Effect.fromNullishOr(yield* find("count"));
    yield* skills.edit(SkillName.make("count"), {
      digest: before.current.digest,
      changes: [{ path: "SKILL.md", text: "---\nname: count\ndescription: Does it.\n---\n\nCount to ten." }],
    });
    const third = yield* hears(`And now ${link("count")}`);
    expect(nothing).toEqual({ text: "", refs: [] });
    expect([timesIn(first.text, "Count to three."), timesIn(first.text, "Then sing.")]).toEqual([1, 1]);
    expect(first.text).toContain("/skills/count");
    // They came in with the message, and that is not told again.
    expect(first.refs).toEqual([refOf(SKILL, "count"), refOf(SKILL, "sing")]);
    expect(second.text).toContain("You have the instructions of the skill count from before, and they are the same");
    expect(second.text).not.toContain("Count to three.");
    expect(third.text).toContain("Count to ten.");
    // The new one has taken the place of the old one, and the other is there as before.
    expect(new Set((yield* parts(id)).map((part) => part.id))).toEqual(
      new Set(["called-skill/count", "called-skill/sing"]),
    );
  }),
);

it.effect("says of a skill that the agent does not have why that is, and brings nothing in", () =>
  Effect.gen(function* () {
    const { write, say, hears, standings, parts, id } = yield* makeCallingHere;
    for (const [name, standing] of [
      ["later", "demand"],
      ["hushed", "off"],
      ["sent", "away"],
    ] as const) {
      yield* write(name, "Never heard.");
      yield* say(projectId, ["later", "demand"], ["hushed", "off"], ["sent", "off"]);
      standings.set(refOf(SKILL, name), standing);
    }
    const said = yield* Effect.forEach(["later", "hushed", "sent", "none", "tides/forms"], (name) =>
      hears(`Do ${link(name)}`),
    );
    const texts = said.map(({ text }) => text);
    expect(texts).toEqual([
      expect.stringContaining("The skill later is not here yet. Bring it in with `equip`, as `skill/later`"),
      expect.stringContaining("The skill hushed is turned off for this conversation"),
      expect.stringContaining("The skill sent is turned off for this conversation"),
      expect.stringContaining("There is no skill none for this conversation"),
      expect.stringContaining("You do not have the skill forms of the MCP server tides"),
    ]);
    expect(texts.join()).not.toContain("Never heard.");
    expect(said.flatMap(({ refs }) => refs)).toEqual([]);
    expect(yield* parts(id)).toEqual([]);
  }),
);

it.effect("gives them again once they were summed up", () =>
  Effect.gen(function* () {
    const { write, say, hears, parts, adds, id } = yield* makeCallingHere;
    yield* write("gap", "Mind the gap.");
    yield* say(projectId, ["gap", "on"]);
    const stateNow = Effect.map(parts(id), (all) => all.map(({ state }) => state));
    yield* hears(`Go ${link("gap")}`);
    const before = yield* stateNow;
    yield* adds(id, { kind: "Compaction" });
    const after = yield* stateNow;
    const again = yield* hears(`Go on ${link("gap")}`);
    expect([before, after, yield* stateNow]).toEqual([["here"], ["summedUp"], ["here"]]);
    expect(again.text).toContain("Mind the gap.");
  }),
);
