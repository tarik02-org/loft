// @module-tag database
import { codingPlugin } from "@loft/plugin-coding/server/plugin";
import { Checkouts } from "@loft/plugin/server/Checkouts";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ProjectOutcomes } from "../src/projects/ProjectOutcomes.ts";
import { add } from "./support/kits/checkouts.ts";
import { arrived, awake, bringProvider, endMachines, folders, inside, later } from "./support/kits/machinery.ts";
import { lettingOut } from "./support/lettingOut.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { saveSettings } from "./support/saidSettings.ts";

endMachines();

const app = lettingOut([], Checkouts);
const Loft = LoftTest({ plugins: [codingPlugin, app.plugin] }).pipe(
  Layer.tap((loft) => Effect.provideContext(saveSettings({ machines: { atOnce: 100 } }), loft)),
);
const COMMIT = "git -c user.name=a -c user.email=a@b.example -c commit.gpgsign=false commit -q --allow-empty -m first";

// With a whole Loft, as what the folders of projects say has to come together with what is known of machines.
layer(Loft, { excludeTestServices: true, timeout: "1 minute" })("a project with a sandbox", (it) => {
  it.effect("is not done while that is awake, nor while it sleeps with something that is only there", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const { box, projectId } = yield* awake(of);
      const path = yield* inside(
        of,
        box,
        `git init -q app && cd app && git remote add origin x && ${COMMIT} && pwd -P`,
      );
      const commit = yield* inside(of, box, "cd app && git rev-parse HEAD");
      yield* add(projectId, box, path);
      const known = Effect.gen(function* () {
        const { inSandboxes } = yield* app.services;
        const outcomes = yield* (yield* ProjectOutcomes).all;
        return {
          checkouts: (yield* inSandboxes).filter((one) => one.projectId === projectId),
          outcomes: outcomes.filter((one) => one.projectId === projectId).map(({ because }) => because),
        };
      });
      const checkout = { projectId, path, environment: box.name };
      expect(yield* known).toEqual({
        checkouts: [{ ...checkout, left: undefined }],
        outcomes: ["sandbox not checked yet"],
      });
      yield* later("16 minutes");
      yield* arrived(box.id, "cold");
      expect(yield* known).toEqual({
        checkouts: [
          { ...checkout, left: { path, hasChanges: false, commits: [commit], place: { path, folders: [] } } },
        ],
        outcomes: ["commits not pushed"],
      });
    }),
  );
});
