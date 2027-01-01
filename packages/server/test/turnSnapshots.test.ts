// @module-tag database
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { History } from "../src/history/History.ts";
import { add, machine } from "./support/kits/checkouts.ts";
import { say, thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call } from "./support/plain.ts";

// The engine must bracket real work, and the saved history must not need the checkout again.
layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("keeps just the changes of each turn, even after a commit and removal of the checkout", () =>
    Effect.gen(function* () {
      const { env, repository, fs, write } = yield* machine;
      const site = yield* repository("site");
      const { projectId, id } = yield* thread([env]);
      yield* add(projectId, env, site);
      yield* write("site/before", "already here\n");
      yield* say(
        id,
        call("bash", {
          command:
            "echo four >> src/a.ts && git add . && git -c user.name=test -c user.email=a@b.example -c commit.gpgsign=false commit -qm change && echo hello > new.txt",
        }),
      );
      yield* say(id, call("edit", { path: "new.txt", edits: [{ oldText: "hello", newText: "bye" }] }));
      yield* fs.remove(site, { recursive: true });
      const history = yield* History;
      const { turns } = yield* history.turns(yield* history.branch(id), { size: { turns: 10, items: 100 } });
      const [, command, edit] = turns;
      expect(command?.compared).toEqual([{ path: site, environment: env.name, isPrimary: true, isMain: true }]);
      expect(command?.files?.map((file) => file.path).toSorted()).toEqual(["new.txt", "src/a.ts"]);
      expect(command?.files?.find(({ path }) => path === "src/a.ts")?.text).toContain("+four");
      expect(edit?.files).toMatchObject([{ path: "new.txt", added: 1, removed: 1 }]);
      expect(edit?.files?.[0]?.text).toContain("-hello\n+bye");
    }),
  );
});
