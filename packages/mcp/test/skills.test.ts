import { McpServer } from "@modelcontextprotocol/server";
import { SkillsExtension, memorySkillFiles } from "@modelcontextprotocol/server/ext/skills";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { expect, it } from "@effect/vitest";

import { McpSkill } from "../src/McpSkills.ts";
import { connect, makeTracker } from "../src/testing/harness.ts";
import { modern, serve } from "../src/testing/servers.ts";

const manifest = "---\nname: forms\ndescription: Fills forms.\n---\nRead [the guide](references/GUIDE.md).\n";
const SkillJson = Schema.fromJsonString(McpSkill);
const decodeSkill = Schema.decodeSync(SkillJson);
const encodeSkill = Schema.encodeSync(SkillJson);
const throughJson = (skill: McpSkill) => decodeSkill(encodeSkill(skill));

it.live("reads the files of a skill, and only those that were listed", () =>
  Effect.gen(function* () {
    const files = { "forms/SKILL.md": manifest, "forms/references/GUIDE.md": "Use a pen." };
    const catalog = yield* Effect.promise(() => SkillsExtension.load(memorySkillFiles(files)));
    const url = yield* serve(
      () => modern(() => new McpServer({ name: "skilled", version: "1" }, { extensions: [catalog] })).serve,
    );
    const { skills } = yield* connect(url);
    const listing = yield* skills.list;
    expect(listing.skills).toMatchObject([{ name: "forms", description: "Fills forms." }]);
    const [listed] = listing.skills;
    if (listed === undefined) {
      throw new Error("no skill is listed");
    }
    const skill = throughJson(listed);
    expect(yield* skills.read(skill)).toMatchObject({
      body: "Read [the guide](references/GUIDE.md).\n",
    });
    const guide = yield* skills.read(skill, "references/GUIDE.md");
    expect(new TextDecoder().decode(guide.bytes)).toBe("Use a pen.");
    expect(yield* Effect.flip(skills.read(skill, "secret.txt"))).toMatchObject({
      _tag: "McpSkillRejected",
      reason: "Unlisted",
    });

    files["forms/references/GUIDE.md"] = "Use a gun.";
    yield* Effect.promise(() => catalog.reload());
    expect(yield* Effect.flip(skills.read(skill, "references/GUIDE.md"))).toMatchObject({
      _tag: "McpSkillRejected",
      reason: "Digest",
    });
  }),
);

it.live("finds no skills where there are none", () =>
  Effect.gen(function* () {
    const { skills } = yield* connect(yield* serve(() => modern(() => makeTracker()).serve));
    expect(yield* skills.list).toEqual({ skills: [], leftOut: [] });
  }),
);
