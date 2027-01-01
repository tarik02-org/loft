// @module-tag database
import { groupOf, InstanceRef, SKILL } from "@loft/domain/Equipment";
import { fileId } from "@loft/domain/FilePlace";
import { SkillName } from "@loft/domain/Skill";
import type * as Thread from "@loft/domain/Thread";
import { onlyIn } from "@loft/domain/Zones";
import { makeRepository, serveGit } from "@loft/utils/testing/gitServer";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Stream from "effect/Stream";
import * as Zip from "effect/encoding/Zip";
import { expect, layer } from "@effect/vitest";

import { previewMove } from "../src/actions/previewMove.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { Equipment } from "../src/equipment/Equipment.ts";
import { WorkspaceFiles } from "../src/files/WorkspaceFiles.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Skills } from "../src/skills/Skills.ts";
import { Threads } from "../src/threads/Threads.ts";
import { manifest } from "./support/fakes/manifest.ts";
import { environment, say, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { ofOwn, projectSays } from "./support/policies.ts";
import { call, resultOf } from "./support/plain.ts";
import { saveSettings } from "./support/saidSettings.ts";

// What only an agent and its files show. What a skill is, and who has which, is in `skillsKept.test.ts`.

const use = (id: Thread.ThreadId, name: string, input: Record<string, unknown>) =>
  Effect.map(say(id, call(name, input)), (items) => resultOf(items)?.text ?? "");

/** Has a skill of these files be there, and turns it on everywhere, alone. */
const bring = Effect.fnUntraced(function* (name: string, files: Readonly<Record<string, string | Uint8Array>>) {
  const [skills, catalog] = [yield* Skills, yield* Catalog];
  const archive = yield* Stream.fromIterable(
    Object.entries(files).map(([path, content]) => Zip.file(`${name}/${path}`, content)),
  ).pipe(Stream.pipeThroughChannel(Zip.encode()), Stream.runCollect);
  const { id: offerId } = yield* skills.unpack(Buffer.concat([...archive]));
  yield* skills.choose({ offerId, add: [{ folder: name, name: SkillName.make(name) }], update: [], remove: [] });
  const equipment = {
    [InstanceRef.make(`skill/${name}`)]: "on",
    [InstanceRef.make("skill/memory-dream")]: "off",
  } as const;
  yield* saveSettings({ ...(yield* catalog.settings), equipment });
});

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("keeps a skill in its project tree, even when called by name or listed through another project", () =>
    Effect.gen(function* () {
      const equipment = yield* Equipment;
      const files = yield* WorkspaceFiles;
      const { id: zoneId } = yield* zone;
      const parent = yield* thread([], null, zoneId);
      const child = yield* thread([], parent.projectId);
      const beside = yield* thread([], null, zoneId);
      yield* projectSays(beside.projectId, ofOwn("thread.read", "allow"));
      const ref = InstanceRef.make("skill/mooring");
      const path = "/skills/mooring/SKILL.md";
      const link = "[$mooring](loft:skill/mooring)";
      yield* (yield* Skills).write({
        name: SkillName.make("mooring"),
        description: "For the harbour.",
        instructions: "Use the east pier.",
        projectId: parent.projectId,
      });

      yield* equipment.bring(child.projectId, ref, "person", child.id);
      expect(yield* use(child.id, "read_mention", { link })).toContain("Use the east pier.");
      expect(new TextDecoder().decode(yield* files.read(child.projectId, path))).toContain("Use the east pier.");

      const read = (target: string) => use(beside.id, "read_mention", { link: target });
      const folder = fileId(child.projectId, { place: null, path: "/skills/" });
      expect(yield* read(`loft:files/${child.projectId}`)).not.toContain("mooring");
      expect(yield* read(`loft:file/${folder}`)).not.toContain("mooring");
      expect(yield* read("loft:skill/mooring")).not.toContain("Use the east pier.");
      expect(yield* use(beside.id, "equip", { what: ref, why: "Moor" })).toContain("There is no");
      yield* Effect.flip(equipment.bring(beside.projectId, ref, "person"));
      yield* Effect.flip((yield* Threads).enqueue(beside.id, { source: "user", text: link }));

      yield* equipment.say(child.projectId, ref, "on");
      expect((yield* previewMove(child.projectId, null)).goes).toContainEqual(
        expect.objectContaining({ setting: "equipment", name: ref }),
      );
      yield* (yield* Projects).move(child.projectId, null);
      expect((yield* Effect.flip(files.read(child.projectId, path))).code).toBe("ENOENT");
      yield* Effect.flip(equipment.share(child.projectId, ref, child.id));
    }),
  );

  it.effect("refuses a skill that left the zone even when it was added for the whole project", () =>
    Effect.gen(function* () {
      const equipment = yield* Equipment;
      const skills = yield* Skills;
      const { id: zoneId } = yield* zone;
      const { id, projectId } = yield* thread([], null, zoneId);
      const name = SkillName.make("compass");
      const ref = InstanceRef.make("skill/compass");
      yield* skills.write({ name, description: "Find north.", instructions: "Look up.", zones: onlyIn(zoneId) });
      yield* equipment.bring(projectId, ref, "person");
      expect(yield* use(id, "read_mention", { link: "loft:skill/compass" })).toContain("Look up.");

      yield* skills.setScope(name, { zones: onlyIn((yield* zone).id) });
      expect(yield* use(id, "read_mention", { link: "loft:skill/compass" })).not.toContain("Look up.");
      yield* Effect.flip(equipment.bring(projectId, ref, "person", id));
    }),
  );

  it.effect("lets agents read a skill and run its scripts, and change nothing", () =>
    Effect.gen(function* () {
      const files = yield* WorkspaceFiles;
      yield* bring("tools", {
        "SKILL.md": manifest("tools"),
        "scripts/deep/say.sh": "#!/bin/bash\necho said $1\n",
      });
      const { id, projectId } = yield* thread();
      const [read, ran, called, write, shell] = [
        yield* use(id, "read", { path: "/skills/tools/SKILL.md" }),
        yield* use(id, "bash", { command: "cd /skills/tools && bash scripts/deep/say.sh hello && ls -R /skills" }),
        yield* use(id, "read_mention", { link: "[$tools](loft:skill/tools)" }),
        yield* use(id, "write", { path: "/skills/mine/SKILL.md", content: "mine" }),
        yield* use(id, "bash", {
          command:
            "for c in 'echo x > /skills/tools/SKILL.md' 'rm -r /skills/tools' 'mv /skills/tools /tmp/x' 'mv /skills /tmp/x' 'mkdir /skills/y' 'chmod 777 /skills/tools/SKILL.md' 'ln -s /tmp /skills/z'; do bash -c \"$c\" 2>/dev/null && echo \"done: $c\"; done; cat /skills/tools/SKILL.md",
        }),
      ];
      const removed = yield* Effect.flip(files.remove(projectId, "/skills", { recursive: true, force: true }));
      yield* (yield* Skills).remove([SkillName.make("tools")]);
      const gone = yield* Effect.flip(files.read(projectId, "/skills/tools/SKILL.md"));
      expect(read).toContain("How to do tools.");
      expect(ran).toContain("said hello");
      expect(ran).toContain("say.sh");
      expect(called).toContain("/skills/tools");
      expect(called).toContain("How to do tools.");
      expect(write).toContain("read-only");
      expect(shell).not.toContain("done:");
      expect(shell).toContain("How to do tools.");
      expect([removed.code, gone.code]).toEqual(["EROFS", "ENOENT"]);
    }),
  );

  // Only a database takes back what a refused step had done, and only settings are kept in one.
  it.effect("changes what is taken from a source as a whole, and forgets its level with the last of it", () =>
    Effect.gen(function* () {
      const [skills, catalog] = [yield* Skills, yield* Catalog];
      const repository = yield* makeRepository();
      yield* repository.commit({ "tide/SKILL.md": manifest("tide"), "moor/SKILL.md": manifest("moor") });
      const { url } = yield* serveGit(repository);
      const { id: offerId } = yield* skills.look({ _tag: "Repository", url, ref: null, folder: "", credential: null });
      const [tide, moor] = [SkillName.make("tide"), SkillName.make("moor")];
      const add = [
        { folder: "tide", name: tide },
        { folder: "moor", name: moor },
      ];
      yield* skills.choose({ offerId, add, update: [], remove: [] });
      const digests = new Map((yield* skills.list).map(({ name, current }) => [name, current.digest]));
      const seen = (name: SkillName) => ({ name, digest: digests.get(name) ?? "" });
      const group = groupOf(SKILL, url.replace(/^http:\/\/|\.git$/g, ""));
      const { equipment = {}, ...settings } = yield* catalog.settings;
      yield* saveSettings({ ...settings, equipment: { ...equipment, [group]: "off", "skill/tide": "on" } });
      const said = Effect.map(catalog.settings, (now) =>
        [group, "skill/tide"].filter((name) => Object.hasOwn(now.equipment ?? {}, name)),
      );

      const refused = yield* Effect.flip(
        skills.choose({
          offerId,
          add: [],
          update: [
            { name: moor, digest: "another" },
            { name: tide, digest: "x" },
          ],
          remove: [seen(tide)],
        }),
      );
      expect(refused.message).toContain("tide was changed in the meantime");
      expect((yield* skills.list).map(({ name }) => name)).toEqual(expect.arrayContaining([tide, moor]));
      expect(yield* said).toEqual([group, "skill/tide"]);

      yield* skills.choose({ offerId, add: [], update: [], remove: [seen(tide)] });
      expect(yield* said).toEqual([group]);
      yield* skills.choose({ offerId, add: [], update: [], remove: [seen(moor)] });
      expect(yield* said).toEqual([]);
    }),
  );

  it.effect("copies a skill's folder to a machine and back, with binary files and programs that still run", () =>
    Effect.gen(function* () {
      const [fs, files] = [yield* FileSystem.FileSystem, yield* WorkspaceFiles];
      const binary = Uint8Array.from({ length: 70_000 }, (_, index) => (index * 7) % 256);
      yield* bring("kit", {
        "SKILL.md": manifest("kit"),
        "bin/it's here.sh": "#!/bin/sh\necho runs\n",
        "data/blob": binary,
      });
      const env = yield* environment((yield* zone).id);
      const { id, projectId } = yield* thread([env]);
      const to = yield* use(id, "copy", {
        from: { at: "workspace", path: "/skills/kit" },
        to: { at: env.name, path: `${env.cwd}/` },
      });
      const ran = yield* use(id, "bash", {
        command: `"./bin/it's here.sh"; test -x data/blob || echo no program; ln -s /etc out`,
        cwd: `${env.cwd}/kit`,
      });
      const back = yield* use(id, "copy", {
        from: { at: env.name, path: `${env.cwd}/kit/` },
        to: { at: "workspace", path: "~/mine" },
      });
      const one = yield* use(id, "copy", {
        from: { at: env.name, path: `${env.cwd}/kit/bin/it's here.sh` },
        to: { at: "workspace", path: "~/one.sh" },
      });
      const intoSkills = yield* use(id, "copy", {
        from: { at: "workspace", path: "~/mine" },
        to: { at: "workspace", path: "/skills/mine" },
      });
      const isProgram = (path: string) => Effect.map(files.stat(projectId, path), ({ mode }) => (mode & 0o100) !== 0);
      expect(to).toContain("Copied 3 files to");
      expect(back).toContain("Copied 3 files to ~/mine on workspace, without 1 symbolic link");
      expect(one).toBe("Copied to ~/one.sh on workspace");
      expect(ran).toBe("runs\nno program");
      expect(Buffer.compare(yield* fs.readFile(`${env.cwd}/kit/data/blob`), binary)).toBe(0);
      expect(Buffer.compare(yield* files.read(projectId, "/workspace/mine/data/blob"), binary)).toBe(0);
      expect([
        yield* isProgram("/workspace/mine/bin/it's here.sh"),
        yield* isProgram("/workspace/one.sh"),
        yield* isProgram("/workspace/mine/SKILL.md"),
      ]).toEqual([true, true, false]);
      expect(intoSkills).toContain("read-only");
    }),
  );
});
