import { EnvironmentId } from "@loft/domain/Environment";
import { FolderId } from "@loft/domain/ProjectFolder";
import { threadOf } from "@loft/domain/testing/threads";
import { NO_ZONE } from "@loft/domain/Zones";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { EnvironmentPrograms } from "../environments/EnvironmentPrograms.ts";
import { Folders } from "../folders/Folders.ts";
import { History } from "../history/History.ts";
import { TurnCapture } from "../history/TurnStore.ts";
import { Projects } from "../projects/Projects.ts";
import type { Equipped } from "../projects/Projects.ts";
import { makeTurnSnapshots } from "./turnSnapshots.ts";

it.effect("keeps the active checkout if a second environment never connects", () => {
  const environments = ["here", "away"].map((name) => ({
    id: EnvironmentId.make(name),
    name,
    target: { _tag: "Ssh", host: name },
    zones: NO_ZONE,
  }));
  const folders = environments.map(({ id, name }) => ({
    environmentId: id,
    id: FolderId.make(name),
    path: "/site",
    isMain: true,
    isRepository: true,
    remote: null,
  }));
  const tree = "a".repeat(40);
  return Effect.gen(function* () {
    const around = (yield* makeTurnSnapshots())(threadOf("one"));
    const capture = yield* Effect.forkChild(around({ starts: true, ends: false }, TurnCapture));
    yield* TestClock.adjust("10 seconds");
    expect((yield* Fiber.join(capture)).start).toEqual([{ folder: "here", tree }]);
  }).pipe(
    Effect.provide([
      Layer.mock(Folders, { list: () => Effect.succeed(folders) }),
      Layer.mock(History, {}),
      Layer.mock(Projects, {
        // SAFETY: the capture only asks for attached environments and the main one.
        equipped: () => Effect.succeed({ environments, settings: { mains: new Map() } } as unknown as Equipped),
      }),
      Layer.mock(EnvironmentPrograms, {
        print: ({ name }) =>
          name === "away" ? Effect.never : Effect.succeed({ text: tree, exitCode: 0, isCut: false, error: "" }),
      }),
    ]),
  );
});
