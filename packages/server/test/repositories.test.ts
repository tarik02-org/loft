// @module-tag database
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Folders } from "../src/folders/Folders.ts";
import { Repositories } from "../src/repositories/Repositories.ts";
import { Projects } from "../src/projects/Projects.ts";
import { say, thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { add, machine } from "./support/kits/checkouts.ts";
import { call } from "./support/plain.ts";

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect(
    "knows the checkouts that agents have been in, and shows them to nobody, but not what a person took away",
    () =>
      Effect.gen(function* () {
        const { env, cwd, git, repository, fs } = yield* machine;
        const site = yield* repository("site");
        const loft = yield* repository("loft");
        yield* git(loft, "remote", "add", "origin", "https://me:s3cret@github.com/a/loft.git");
        yield* fs.makeDirectory(`${cwd}/plain`);
        const { id, projectId } = yield* thread([env]);
        yield* say(id, call("bash", { command: `cd ${site}/src && ls` }));
        yield* say(id, call("bash", { command: "ls", cwd: `${cwd}/plain` }));
        yield* say(id, call("read", { path: `${loft}/src/a.ts` }));
        const { checkouts } = yield* Repositories;
        const folders = yield* Folders;
        const first = yield* checkouts(projectId).pipe(waitUntil("both checkouts", (all) => all.length >= 2));
        const shown = yield* folders.list(projectId);
        yield* folders.remove((yield* add(projectId, env, site)).id, "person");
        const left = yield* checkouts(projectId);
        yield* (yield* Projects).equip(projectId, { detach: [env.id] });
        const seen = { site, loft, first, shown, left, detached: yield* checkouts(projectId) };
        expect(seen.first.map(({ path, remote }) => [path, remote])).toEqual([
          [seen.site, null],
          [seen.loft, "https://github.com/a/loft.git"],
        ]);
        expect(seen.shown).toEqual([]);
        expect(seen.left.map(({ path }) => path)).toEqual([seen.loft]);
        expect(seen.detached).toEqual([]);
      }),
  );
});
