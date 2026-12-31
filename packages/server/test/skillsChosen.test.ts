import { credentialRefOf } from "@loft/domain/Credential";
import { ProjectId } from "@loft/domain/Project";
import { SkillName } from "@loft/domain/Skill";
import type { ChooseSkills } from "@loft/domain/Skill";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { manifest } from "./support/fakes/manifest.ts";
import { makeSkillsHere } from "./support/kits/skillsHere.ts";

const named = (name: string) => SkillName.make(name);
const NOTHING: Omit<ChooseSkills, "offerId"> = { add: [], update: [], remove: [] };

/** With `tide` and `moor` taken from a repository that has `knot` too, and what a person has seen of them. */
const taken = Effect.gen(function* () {
  const here = yield* makeSkillsHere();
  const { skills, repository, bring, find } = here;
  const { at, commit } = repository();
  commit({ "tide/SKILL.md": manifest("tide"), "moor/SKILL.md": manifest("moor"), "knot/SKILL.md": manifest("knot") });
  yield* bring(at(), ["tide", "tide"], ["moor", "our-moor"]);
  return {
    ...here,
    at,
    commit,
    look: Effect.map(skills.look(at()), ({ id }) => id),
    seen: (name: string) =>
      Effect.map(find(name), (skill) => ({ name: named(name), digest: skill?.current.digest ?? "" })),
    names: Effect.map(skills.list, (all) => all.map(({ name }) => name)),
  };
});

it.effect("adds, updates and removes in one step, as the person has seen it", () =>
  Effect.gen(function* () {
    const { skills, commit, look, seen, names, texts, find } = yield* taken;
    const shown = commit({ "tide/SKILL.md": manifest("tide", "High.") });
    const offerId = yield* look;
    // Whatever the repository has by then.
    commit({ "tide/SKILL.md": manifest("tide", "Low."), "knot/SKILL.md": manifest("knot", "Slack.") });
    const chosen: ChooseSkills = {
      offerId,
      add: [{ folder: "knot", name: named("our-knot") }],
      update: [yield* seen("tide")],
      remove: [yield* seen("our-moor")],
    };
    yield* skills.choose(chosen);
    expect(yield* names).toEqual(["our-knot", "tide"]);
    expect(yield* texts("tide")).toEqual({ "SKILL.md": manifest("tide", "High.") });
    expect(yield* texts("our-knot")).toEqual({ "SKILL.md": manifest("knot") });
    expect(yield* find("tide")).toMatchObject({ current: { commit: shown }, newer: null });
    expect(yield* find("our-knot")).toMatchObject({ source: { folder: "knot" } });

    // The answer may have been lost on its way, and the same is asked again.
    yield* skills.choose({ ...chosen, add: [] });
    expect(yield* names).toEqual(["our-knot", "tide"]);
  }),
);

it.effect("updates one under the name that it has here, and looks for newer ones of all from there", () =>
  Effect.gen(function* () {
    const { skills, bring, at, commit, look, seen, names, texts, find } = yield* taken;
    // Of the same source, also if it was read with a credential.
    yield* bring(at({ credential: credentialRefOf("forge") }), ["knot", "knot"]);
    commit({
      "tide/SKILL.md": manifest("tide", "High."),
      "moor/SKILL.md": manifest("moor", "Fast."),
      "knot/SKILL.md": manifest("knot", "Slack."),
    });
    yield* skills.check(named("tide"));
    expect((yield* find("our-moor"))?.newer).not.toBeNull();
    expect((yield* find("knot"))?.newer).not.toBeNull();
    yield* skills.choose({ ...NOTHING, offerId: yield* look, update: [yield* seen("our-moor")] });
    expect(yield* names).toEqual(["knot", "our-moor", "tide"]);
    expect(yield* texts("our-moor")).toEqual({ "SKILL.md": manifest("moor", "Fast.") });
    expect((yield* find("our-moor"))?.newer).toBeNull();
    // The other one waits until somebody wants it.
    expect((yield* find("tide"))?.newer).not.toBeNull();
    expect(yield* texts("tide")).toEqual({ "SKILL.md": manifest("tide") });
  }),
);

it.effect("refuses what is another one by now than the person has seen", () =>
  Effect.gen(function* () {
    const { skills, commit, look, seen, names, texts, write, bring, repository } = yield* taken;
    const before = yield* seen("tide");
    commit({ "tide/SKILL.md": manifest("tide", "High."), "moor/SKILL.md": null });
    const first = yield* look;
    yield* skills.choose({ ...NOTHING, offerId: first, update: [before] });
    commit({ "tide/SKILL.md": manifest("tide", "Low.") });
    const offerId = yield* look;
    yield* write("own");
    const { at, commit: commitThere } = repository();
    commitThere({ "tide/SKILL.md": manifest("tide") });
    yield* bring(at(), ["tide", "other-tide"]);

    const refused = (chosen: Partial<ChooseSkills>) =>
      Effect.map(Effect.flip(skills.choose({ ...NOTHING, offerId, ...chosen })), ({ message }) => message);
    expect(yield* refused({ update: [before] })).toContain("tide was changed in the meantime");
    expect(yield* refused({ remove: [before] })).toContain("tide was changed in the meantime");
    expect(yield* refused({ update: [{ name: named("gone"), digest: "" }] })).toContain(
      "gone was changed in the meantime",
    );
    expect(yield* refused({ update: [yield* seen("our-moor")] })).toContain("our-moor is no longer at its source");
    expect(yield* refused({ add: [{ folder: "tide", name: named("again") }] })).toContain("tide was already imported");
    expect(yield* refused({ add: [{ folder: "knot", name: named("own") }] })).toContain(
      "A skill called own already exists",
    );
    // What is from elsewhere is not a matter of this source.
    expect(yield* refused({ remove: [yield* seen("own")] })).toContain("own was changed in the meantime");
    expect(yield* refused({ remove: [yield* seen("other-tide")] })).toContain("other-tide was changed in the meantime");

    expect(yield* names).toEqual(["other-tide", "our-moor", "own", "tide"]);
    expect(yield* texts("tide")).toEqual({ "SKILL.md": manifest("tide", "High.") });
  }),
);

it.effect("keeps what is said of a source for as long as one of its skills is here", () =>
  Effect.gen(function* () {
    const { skills, look, seen, find, say, sayOfSource, saidIn } = yield* taken;
    const project = ProjectId.make("harbour");
    const tide = yield* find("tide");
    yield* say(project, ["tide", "on"]);
    yield* tide === undefined ? Effect.void : sayOfSource(project, tide, "off");
    const [, group] = yield* saidIn(project);
    const offerId = yield* look;

    yield* skills.choose({ ...NOTHING, offerId, remove: [yield* seen("tide")] });
    expect(yield* saidIn(project)).toEqual([group]);
    // One goes and another one comes: there is always one.
    yield* skills.choose({
      ...NOTHING,
      offerId,
      add: [{ folder: "knot", name: named("knot") }],
      remove: [yield* seen("our-moor")],
    });
    expect(yield* saidIn(project)).toEqual([group]);
    yield* skills.remove([named("knot")]);
    expect(yield* saidIn(project)).toEqual([]);
  }),
);
