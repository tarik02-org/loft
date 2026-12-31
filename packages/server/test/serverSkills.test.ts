// @module-tag database
import { ModelId } from "@loft/domain/Model";
import { InstanceRef } from "@loft/domain/Equipment";
import type { Level } from "@loft/domain/Equipment";
import { SkillName } from "@loft/domain/Skill";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { sendMessage } from "../src/actions/sendMessage.ts";
import { startThread } from "../src/actions/startThread.ts";
import { Equipment } from "../src/equipment/Equipment.ts";
import { WorkspaceFiles } from "../src/files/WorkspaceFiles.ts";
import { Skills } from "../src/skills/Skills.ts";
import { Threads } from "../src/threads/Threads.ts";
import { manifest } from "./support/fakes/manifest.ts";
import { say, settled, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { texts } from "./support/plain.ts";
import { added } from "./support/kits/mcpServer.ts";
import { serveSkills } from "./support/fakes/skillServer.ts";
import { projectIn } from "./support/threads.ts";

const forms = SkillName.make("forms");
const link = (server: string, name = "forms") => `[$${server}/${name}](loft:skill/${server}/${name})`;

/** A server with these skills, and a thread of a project where servers are so usual. */
const talking = Effect.fnUntraced(function* (files: Record<string, string>, level: Level = "demand") {
  const served = yield* serveSkills(files);
  const { id: zoneId } = yield* zone;
  const { name } = yield* added(served.url, [zoneId]);
  const project = yield* projectIn(zoneId, { name: `at ${name}`, settings: { equipment: { [`mcp/${name}`]: level } } });
  const { id } = yield* startThread({
    place: { projectId: project.id },
    model: ModelId.make("demo/echo"),
    effort: null,
    message: { text: "hello", attachmentIds: [] },
  });
  yield* settled(id, 0);
  return { ...served, name, id, projectId: project.id };
});
const send = Effect.fnUntraced(function* (id: ThreadId, text: string) {
  const items = yield* (yield* Threads).itemsAfter(id, 0);
  yield* sendMessage(id, { text, attachmentIds: [] });
  return yield* settled(id, items.at(-1)?.position ?? 0);
});
/** The model answers `?` with all that it was told. */
const known = Effect.fnUntraced(function* (id: ThreadId) {
  return texts(yield* say(id, "?")).at(-1) ?? "";
});
const timesIn = (text: string, part: string) => text.split(part).length - 1;

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("gives the agent a server's skill with the message, its files, and the server itself", () =>
    Effect.gen(function* () {
      const skills = yield* Skills;
      const own = (yield* skills.list).some(({ name }) => name === forms);
      if (!own) {
        yield* skills.write({ name: forms, description: "One's own.", instructions: "My own way." });
      }
      const { name, id, projectId } = yield* talking({
        "forms/SKILL.md": manifest("forms"),
        "forms/references/GUIDE.md": "Use a pen.",
        "sums/SKILL.md": manifest("sums"),
      });
      const standing = Effect.map(
        Effect.flatMap(Equipment, (equipment) => equipment.of(projectId, id)),
        (all) => all.find(({ instance }) => instance.ref === InstanceRef.make(`mcp/${name}`))?.standing,
      );
      const before = yield* standing;
      yield* send(id, `Please ${link(name)} this`);
      const told = yield* known(id);
      const files = yield* WorkspaceFiles;
      const guide = yield* files.read(projectId, `/skills/${name}.forms/references/GUIDE.md`);
      const offered = (yield* skills.offered(projectId, id)).map((one) => one.name);
      const seen = {
        name,
        before,
        after: yield* standing,
        told,
        guide: new TextDecoder().decode(guide),
        offered,
        own: (yield* skills.list).filter((skill) => skill.name === forms).map(({ source }) => source._tag),
      };
      expect([seen.before, seen.after]).toEqual(["demand", "here"]);
      expect(timesIn(seen.told, "How to do forms.")).toBe(1);
      // Behind the words that call it.
      expect(seen.told).toContain("Please");
      expect(seen.told.indexOf("Please")).toBeLessThan(seen.told.indexOf("How to do forms."));
      expect(seen.told).toContain(`/skills/${seen.name}.forms`);
      expect(seen.told).not.toContain("How to do sums.");
      expect(seen.told).not.toContain("My own way.");
      expect(seen.guide).toBe("Use a pen.");
      expect(seen.offered).toContain(`${seen.name}.forms`);
      expect(seen.offered).not.toContain(`${seen.name}.sums`);
      // It is not taken into one's own, and nothing is written over.
      expect(seen.own).toEqual(["Own"]);
    }),
  );

  it.effect(
    "has it from the first message of a new project on, for all of its threads, and as it was when it was called",
    () =>
      Effect.gen(function* () {
        const files = { "forms/SKILL.md": manifest("forms") };
        const { url, reload } = yield* serveSkills(files);
        const { id: zoneId } = yield* zone;
        const { name } = yield* added(url, [zoneId]);
        const { id, projectId } = yield* startThread({
          place: { parentId: null, environmentIds: [], zoneId },
          model: ModelId.make("demo/echo"),
          effort: null,
          message: { text: `Do ${link(name)}`, attachmentIds: [] },
        });
        yield* settled(id, 0);
        const first = yield* known(id);

        files["forms/SKILL.md"] = manifest("forms", "Then sing.");
        yield* reload;
        const forked = yield* (yield* Threads).fork(id);
        const read = Effect.map(
          Effect.flatMap(WorkspaceFiles, (all) => all.read(projectId, `/skills/${name}.forms/SKILL.md`)),
          (bytes) => new TextDecoder().decode(bytes),
        );
        const kept = yield* read;
        yield* send(forked.id, `Again ${link(name)}`);
        const seen = {
          first,
          isShared: forked.projectId === projectId,
          kept,
          second: yield* known(forked.id),
          now: yield* read,
        };
        expect(seen.first).toContain("How to do forms.");
        expect(seen.isShared).toBe(true);
        // What a server changes is nothing that somebody has chosen.
        expect(seen.kept).not.toContain("Then sing.");
        expect(seen.second).toContain("Then sing.");
        expect(seen.now).toContain("Then sing.");
      }),
  );
});
