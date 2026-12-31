import { ProjectId } from "@loft/domain/Project";
import { SubscriptionId } from "@loft/domain/Subscription";
import { ThreadId } from "@loft/domain/Thread";
import type { WaitsFor } from "@loft/domain/WaitsFor";
import { PluginId } from "@loft/domain/Plugin";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { makeAtWork } from "./AtWorkLive.ts";
import { OldThreadStore } from "./OldThreadStore.ts";
import type { Rest } from "./OldThreadStore.ts";
import { Waiting } from "./Waiting.ts";

const HOUR = 3_600_000;
const plugin = PluginId.make("automation");
const said = { name: "", since: 0 };

/** Each is a project with one thread. */
const PROJECTS: Readonly<Record<string, Partial<Rest> & { readonly waits?: ReadonlyArray<WaitsFor> }>> = {
  works: { isWorking: true },
  rests: {},
  "asks the person": { needsPerson: true },
  "waits for a call": { waits: [{ _tag: "Turn", ...said }] },
  "waits for a review": { waits: [{ _tag: "Event", ...said, subscriptionId: SubscriptionId.make("one") }] },
  "goes on in an hour": { waits: [{ _tag: "OfPlugin", ...said, at: HOUR, plugin, id: "a", kind: "repeats" }] },
  "goes on next week": { waits: [{ _tag: "OfPlugin", ...said, at: 7 * 24 * HOUR, plugin, id: "b", kind: "work" }] },
  "is settled": {
    closedAt: 0,
    waits: [{ _tag: "OfPlugin", ...said, at: HOUR, plugin, id: "c", kind: "work" }],
  },
};

it.effect("counts what works, and what goes on by itself within hours", () =>
  Effect.gen(function* () {
    const { projects } = yield* makeAtWork();
    expect([...(yield* projects)]).toEqual(["works", "waits for a call", "goes on in an hour"]);
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        Layer.mock(OldThreadStore, {
          all: Effect.succeed(
            Object.entries(PROJECTS).map(([name, { isWorking = false, closedAt = null, needsPerson = false }]) => ({
              id: ThreadId.make(name),
              projectId: ProjectId.make(name),
              updatedAt: 0,
              isBusy: isWorking || needsPerson,
              isWorking,
              isNew: false,
              parentId: null,
              closedAt,
              reopenedAt: null,
              isKeptOpen: false,
              needsPerson,
              asksAside: false,
              hasFailed: false,
              isClean: false,
            })),
          ),
        }),
        Layer.mock(Waiting, {
          all: Effect.succeed(
            new Map(
              Object.entries(PROJECTS).flatMap(([name, { waits }]) => (waits ? [[ThreadId.make(name), waits]] : [])),
            ),
          ),
        }),
      ),
    ),
  ),
);
