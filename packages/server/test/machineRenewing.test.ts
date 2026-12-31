import type { SaveTemplate } from "@loft/domain/Template";
import { onlyIn } from "@loft/domain/Zones";
import { expect, layer } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { Machines } from "../src/machines/Machines.ts";
import { MachineTemplates } from "../src/machines/MachineTemplates.ts";
import {
  arrived,
  awake,
  bringProvider,
  endMachines,
  folders,
  inside,
  machine,
  made,
  MISSING_IMAGE,
  using,
} from "./support/kits/machinery.ts";
import { MachinesHere } from "./support/kits/machinesHere.ts";

endMachines();

const SAID = {
  image: "debian",
  cpus: 1,
  memoryMb: 512,
  setup: "echo made >> ~/setup-ran",
  folders: ["~/work"],
  retention: {},
} as const;

/** One that is awake, with a file that is kept and one that is not, and its template, which can say something else. */
const boxOf = Effect.fnUntraced(function* (altered?: Parameters<typeof bringProvider>[1]) {
  const of = yield* folders({ suspend: true, keepsDisk: true, resize: ["cpus", "memoryMb", "diskGb"] });
  yield* bringProvider(of, altered);
  const { box: one, templateId, zoneId } = yield* awake(of, SAID);
  yield* inside(of, one, "echo tide > ~/work/kept; echo tide > ~/lost");
  const templates = yield* MachineTemplates;
  const { name } = yield* templates.get(templateId);
  const says = (change: Partial<SaveTemplate>) =>
    templates.update(templateId, { ...SAID, name, provider: of.id, zones: onlyIn(zoneId), ...change });
  return { of, one, says };
});
const box = boxOf();
const filesOf = "ls ~ ~/work | tr '\\n' ' '; cat ~/setup-ran | wc -l";

layer(MachinesHere, { excludeTestServices: true, timeout: "1 minute" })(
  "a machine whose template has changed",
  (it) => {
    it.effect("is made anew for another image, with its folders and its name, and all else of it is gone", () =>
      Effect.gen(function* () {
        const { of, one, says } = yield* box;
        const { renew } = yield* Machines;
        expect(yield* renew(one.id, { may: "ask" })).toBe("live");
        yield* says({ image: "debian:14", memoryMb: 1024 });
        const [before] = yield* made(of);
        expect(yield* renew(one.id, { may: "ask" })).toBe("anew");
        expect(yield* renew(one.id, { may: "restart" })).toBe("anew");
        expect(yield* machine(one.id)).toMatchObject({ state: "hot", wanted: "hot", spec: { image: "debian" } });
        expect(yield* renew(one.id, { may: "anew" })).toBe("anew");
        // Whoever comes meanwhile waits until it is there again.
        yield* using(one, Effect.void);
        const now = yield* arrived(one.id, "hot");
        expect(now).toMatchObject({ problem: null, spec: { image: "debian:14", memoryMb: 1024 } });
        expect(now).not.toHaveProperty("isRenewing");
        const [after, ...others] = yield* made(of);
        expect(others).toEqual([]);
        expect(after?.folder).not.toBe(before?.folder);
        const files = yield* inside(of, one, filesOf);
        expect(files).toContain("kept");
        expect(files).not.toContain("lost");
        expect(yield* renew(one.id, { may: "ask" })).toBe("live");
      }),
    );

    it.effect("is changed as it is where that is enough, and keeps what a person has changed of it", () =>
      Effect.gen(function* () {
        const { of, one, says } = yield* box;
        const { renew, resize } = yield* Machines;
        yield* resize(one.id, { size: { cpus: 1, memoryMb: 2048, diskGb: 32 }, may: "live" });
        yield* says({ cpus: 2, memoryMb: 1024, retention: { coolAfterMinutes: 5 } });
        expect(yield* renew(one.id, { may: "live" })).toBe("live");
        expect(yield* machine(one.id)).toMatchObject({
          state: "hot",
          spec: { cpus: 2, memoryMb: 2048, retention: { coolAfterMinutes: 5 } },
          fromTemplate: { cpus: 2, memoryMb: 1024 },
        });
        expect(yield* inside(of, one, filesOf)).toContain("lost");
      }),
    );

    it.effect("sleeps on if it was asleep, and is what its template says once it wakes", () =>
      Effect.gen(function* () {
        const { of, one, says } = yield* box;
        const machines = yield* Machines;
        yield* machines.update(one.id, { wanted: "cold" });
        yield* arrived(one.id, "cold");
        yield* says({ image: "debian:14" });
        expect(yield* machines.renew(one.id, { may: "anew" })).toBe("anew");
        yield* arrived(one.id, "archived");
        yield* says({ image: "debian:15" });
        expect(yield* machines.renew(one.id, { may: "live" })).toBe("live");
        yield* using(one, Effect.void);
        expect(yield* arrived(one.id, "hot")).toMatchObject({ spec: { image: "debian:15" } });
        expect(yield* inside(of, one, filesOf)).toContain("kept");
      }),
    );

    it.effect("has other folders without being made anew, also asleep, and its next archive takes them", () =>
      Effect.gen(function* () {
        const { of, one, says } = yield* box;
        const machines = yield* Machines;
        yield* inside(of, one, "mkdir ~/data; echo tide > ~/data/more");
        const before = yield* made(of);
        yield* machines.update(one.id, { wanted: "cold" });
        yield* arrived(one.id, "cold");
        // The last one can't be there, and is in nobody's way.
        yield* says({ folders: ["~/work", "~/data", "/proc/loft"] });
        expect(yield* machines.renew(one.id, { may: "live" })).toBe("live");
        expect(yield* machine(one.id)).toMatchObject({
          state: "cold",
          spec: { folders: ["~/work", "~/data", "/proc/loft"] },
        });
        expect((yield* made(of)).map(({ folder }) => folder)).toEqual(before.map(({ folder }) => folder));
        yield* machines.update(one.id, { wanted: "archived" });
        expect(yield* arrived(one.id, "archived")).toMatchObject({ state: "archived", problem: null });
        yield* says({ folders: ["~/work", "~/data"] });
        yield* machines.renew(one.id, { may: "live" });
        yield* using(one, Effect.void);
        expect(yield* inside(of, one, "cat ~/work/kept ~/data/more")).toBe("tide\ntide");
      }),
    );

    it.effect("does not give up a machine for an archive without a folder that it got meanwhile", () =>
      Effect.gen(function* () {
        const [begun, goesOn] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
        const { of, one, says } = yield* boxOf((provider) => ({
          ...provider,
          start: (ref) =>
            Deferred.succeed(begun, undefined).pipe(
              Effect.andThen(Deferred.await(goesOn)),
              Effect.andThen(provider.start(ref)),
            ),
        }));
        const machines = yield* Machines;
        yield* inside(of, one, "mkdir ~/data; echo tide > ~/data/more");
        yield* machines.update(one.id, { wanted: "archived" });
        yield* Deferred.await(begun);
        yield* says({ folders: ["~/work", "~/data"] });
        expect(yield* machines.renew(one.id, { may: "live" })).toBe("live");
        yield* Deferred.succeed(goesOn, undefined);
        yield* arrived(one.id, "archived");
        yield* using(one, Effect.void);
        expect(yield* inside(of, one, "cat ~/data/more")).toBe("tide");
      }),
    );

    it.effect("is made anew with the folders that it had and those that it gets", () =>
      Effect.gen(function* () {
        const { of, one, says } = yield* box;
        const { renew } = yield* Machines;
        yield* inside(of, one, "mkdir ~/data; echo tide > ~/data/more");
        yield* says({ image: "debian:14", folders: ["~/data"] });
        expect(yield* renew(one.id, { may: "anew" })).toBe("anew");
        yield* using(one, Effect.void);
        expect(yield* arrived(one.id, "hot")).toMatchObject({ problem: null, spec: { folders: ["~/data"] } });
        expect(yield* inside(of, one, "cat ~/work/kept ~/data/more; ls ~")).toBe("tide\ntide\ndata\nsetup-ran\nwork");
      }),
    );

    it.effect("keeps its folders where it cannot be made, until its template is mended", () =>
      Effect.gen(function* () {
        const { of, one, says } = yield* box;
        const { renew } = yield* Machines;
        yield* says({ image: MISSING_IMAGE });
        yield* renew(one.id, { may: "anew" });
        const failed = yield* arrived(one.id, "hot");
        expect(failed).toMatchObject({ state: "archived", problem: expect.stringContaining(MISSING_IMAGE) });
        expect(yield* made(of)).toEqual([]);
        yield* says({ image: "debian:14" });
        expect(yield* renew(one.id, { may: "live" })).toBe("live");
        expect(yield* machine(one.id)).toMatchObject({ problem: null });
        yield* using(one, Effect.void);
        expect(yield* inside(of, one, filesOf)).toContain("kept");
        expect(yield* (yield* FileSystem.FileSystem).readDirectory(of.root)).toHaveLength(1);
      }),
    );
  },
);
