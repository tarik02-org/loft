import type { McpServerName } from "@loft/domain/McpServer";
import type { ProjectId } from "@loft/domain/Project";
import { SkillName } from "@loft/domain/Skill";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { CalledSkillStore } from "../../../src/skills/CalledSkillStore.ts";
import { versionOf } from "./skillStore.ts";

/** Projects where skills are called, and the servers that have them. */
export class CalledSkillGround extends Context.Service<
  CalledSkillGround,
  { readonly project: Effect.Effect<ProjectId>; readonly server: Effect.Effect<McpServerName> }
>()("@loft/server/test/CalledSkillGround") {}

const [forms, sums] = [SkillName.make("forms"), SkillName.make("sums")];

/** What a store of called skills promises, wherever it keeps them. */
export const calledSkillStoreContract = <E>(where: Layer.Layer<CalledSkillStore | CalledSkillGround, E>) => {
  layer(where)("a store of called skills", (it) => {
    it.effect("has each as it was called last, in the project where it was called", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* CalledSkillStore, yield* CalledSkillGround];
        const [projectId, elsewhere, server] = [yield* ground.project, yield* ground.project, yield* ground.server];
        const old = versionOf("old", { "SKILL.md": "Use a pen.", "goes.md": "x" });
        yield* store.put(projectId, { server, name: sums, version: versionOf("sums", { "SKILL.md": "Add." }) });
        yield* store.put(projectId, { server, name: forms, version: old });
        yield* store.put(elsewhere, { server, name: forms, version: old });
        const { files: _files, ...version } = versionOf("new", {});
        yield* store.put(projectId, { server, name: forms, version: versionOf("new", { "SKILL.md": "Use a gun." }) });
        const [skills, files] = [yield* store.ofProject(projectId), yield* store.files(projectId)];
        const at = { projectId, server, name: forms };
        const read = (path: string, id = projectId) =>
          Effect.map(
            store.content({ ...at, projectId: id, path }),
            (bytes) => bytes && new TextDecoder().decode(bytes),
          );
        expect(skills.map(({ name }) => name)).toEqual([forms, sums]);
        expect(skills[0]).toMatchObject({ ...at, version });
        expect(files).toEqual([
          { ...at, path: "SKILL.md", size: 10, isExecutable: false, digest: "new/SKILL.md" },
          { ...at, name: sums, path: "SKILL.md", size: 4, isExecutable: false, digest: "sums/SKILL.md" },
        ]);
        expect([yield* read("SKILL.md"), yield* read("goes.md")]).toEqual(["Use a gun.", undefined]);
        expect([yield* read("SKILL.md", elsewhere), yield* read("goes.md", elsewhere)]).toEqual(["Use a pen.", "x"]);
      }),
    );
  });
};
