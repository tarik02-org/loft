import type { SaveTemplate } from "@loft/domain/Template";
import { ProviderError } from "@loft/plugin/server/EnvironmentProvider";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { MachineRecords } from "../src/environments/MachineRecords.ts";
import { Machines } from "../src/machines/Machines.ts";
import { arrived, awake, bringProvider, endMachines, folders, inside, later } from "./support/kits/machinery.ts";
import type { Folders } from "./support/kits/machinery.ts";
import { MachinesHere, seesCheckout } from "./support/kits/machinesHere.ts";

endMachines();

const GIT = "git -c user.name=a -c user.email=a@b.example -c commit.gpgsign=false";
const CLONE = `git init -q --bare -b main origin && git clone -q origin app 2>/dev/null && cd app && ${GIT} commit -q --allow-empty -m first && git push -q origin HEAD`;

const clone = (into: string) => `git clone -q origin ${into} && cd ${into} && echo x > file && pwd -P`;

/** One that is awake, with a checkout in it whose only commit is pushed. */
const withCheckout = Effect.fnUntraced(function* (of: Folders, said: Partial<SaveTemplate> = {}) {
  const { box, projectId } = yield* awake(of, said);
  yield* inside(of, box, CLONE);
  const path = yield* inside(of, box, "cd app && pwd -P");
  yield* seesCheckout(projectId, box.id, path);
  const left = Effect.map(
    Effect.flatMap(MachineRecords, ({ get }) => get(box.id)),
    (record) => record?.checkouts,
  );
  return { box, projectId, path, left, run: (command: string) => inside(of, box, `cd app && ${command}`) };
});

layer(MachinesHere, { excludeTestServices: true, timeout: "1 minute" })("checkouts of machines that sleep", (it) => {
  it.effect("are looked at before that, and nobody says what is in one that is awake", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const { box, path, left, run } = yield* withCheckout(of);
      const machines = yield* Machines;
      const sleep = Effect.andThen(later("16 minutes"), arrived(box.id, "cold"));
      const wake = Effect.andThen(machines.update(box.id, { wanted: "hot" }), arrived(box.id, "hot"));

      expect(yield* left).toBeNull();
      yield* sleep;
      expect(yield* left).toEqual([{ path, hasChanges: false, commits: [] }]);

      yield* wake;
      expect(yield* left).toBeNull();
      yield* run("echo new > file");
      yield* sleep;
      const place = { path, folders: [] };
      expect(yield* left).toEqual([{ path, hasChanges: true, commits: [], place }]);

      yield* wake;
      yield* run(`git add file && ${GIT} commit -qm second && ${GIT} commit -q --allow-empty -m third`);
      const last = yield* run("git rev-parse HEAD");
      yield* sleep;
      expect(yield* left).toEqual([{ path, hasChanges: false, commits: [last], place }]);

      yield* wake;
      yield* run("cd .. && rm -rf app");
      yield* sleep;
      expect(yield* left).toEqual([{ path, hasChanges: false, commits: [] }]);
    }),
  );

  it.effect("discards a hot check overtaken by activity and reuses the next one until somebody works there", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      let meanwhile: Effect.Effect<void> = Effect.void;
      yield* bringProvider(of, (provider) => ({
        ...provider,
        open: (...asked) => Effect.andThen(meanwhile, provider.open(...asked)),
      }));
      const { box, path, left, run } = yield* withCheckout(of);
      const machines = yield* Machines;
      const check = machines.checkOnSettle(box.id);
      meanwhile = machines.touch(box);
      yield* check;
      expect(yield* left).toBeNull();
      meanwhile = Effect.void;
      yield* check;
      const clean = [{ path, hasChanges: false, commits: [] }];
      expect(yield* left).toEqual(clean);
      yield* run("touch local");
      yield* check;
      expect(yield* left).toEqual(clean);
      yield* machines.touch(box);
      expect(yield* left).toBeNull();
      yield* Effect.scoped(Effect.andThen(machines.inUseOnSettle(Effect.succeed([box.id])), check));
      expect(yield* left).toBeNull();
      yield* check;
      expect(yield* left).toEqual([{ path, hasChanges: true, commits: [], place: { path, folders: [] } }]);
    }),
  );

  it.effect("are known by where they really are, and by the folders of their sandbox that this is in", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const { box, projectId, left } = yield* withCheckout(of, { folders: ["~/work", "~/linked"] });
      const paths = [
        yield* inside(of, box, clone("work/one")),
        yield* inside(of, box, `mkdir there && rm -rf linked && ln -s there linked && ${clone("linked/two")}`),
        // What `tar` keeps of it is the link.
        yield* inside(of, box, `${clone("apart")} && ln -s ../apart ../work/three`),
      ];
      yield* Effect.forEach(paths, (path) => seesCheckout(projectId, box.id, path));
      yield* later("16 minutes");
      yield* arrived(box.id, "cold");
      expect((yield* left)?.slice(1).map(({ place }) => place)).toEqual([
        { path: paths[0], folders: ["~/work"] },
        { path: paths[1], folders: ["~/linked"] },
        { path: paths[2], folders: [] },
      ]);
    }),
  );

  it.effect("have nothing to push without a remote, or in a folder for what is thrown away", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const { box, projectId, left } = yield* withCheckout(of);
      const own = `${GIT} commit -q --allow-empty -m own && echo x > file && pwd -P`;
      const trial = yield* inside(of, box, `git init -q trial && cd trial && ${own}`);
      const tossed = yield* inside(of, box, `git clone -q origin ../tossed && cd ../tossed && ${own}`);
      yield* Effect.forEach([trial, tossed], (path) => seesCheckout(projectId, box.id, path));
      yield* later("16 minutes");
      yield* arrived(box.id, "cold");
      const nothing = { hasChanges: false, commits: [] };
      expect((yield* left)?.slice(1)).toEqual([
        // All that is in it is only there.
        { path: trial, ...nothing, hasNoRemote: true, place: { path: trial, folders: [] } },
        { path: tossed, ...nothing },
      ]);
    }),
  );

  it.effect("are known as well once it is archived", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const { box, path, left, run } = yield* withCheckout(of);
      yield* run("echo new > file");
      yield* (yield* Machines).update(box.id, { wanted: "archived" });
      yield* arrived(box.id, "archived");
      expect(yield* left).toMatchObject([{ path, hasChanges: true, commits: [] }]);
    }),
  );

  it.effect("keep none awake that cannot be looked at, and are not known then", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      let isDeaf = false;
      yield* bringProvider(of, (provider) => ({
        ...provider,
        open: (...asked) =>
          isDeaf
            ? Effect.fail(new ProviderError({ reason: "Unavailable", detail: "It does not answer" }))
            : provider.open(...asked),
      }));
      const { box, left } = yield* withCheckout(of);
      isDeaf = true;
      yield* later("16 minutes");
      expect((yield* arrived(box.id, "cold"))?.problem).toBeNull();
      expect(yield* left).toBeNull();
    }),
  );
});
