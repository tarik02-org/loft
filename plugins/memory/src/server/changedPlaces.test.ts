import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import { expect, it } from "vite-plus/test";

import { scopeKey } from "../Memory.ts";
import type { MemoryScope } from "../Memory.ts";
import { changedPlaces } from "./changedPlaces.ts";

const zoneId = ZoneId.make("z");
const PIER: MemoryScope = { _tag: "Project", zoneId, projectId: ProjectId.make("pier") };
const ZONE: MemoryScope = { _tag: "Zone", zoneId };
const [dream, other] = [ThreadId.make("dream"), ThreadId.make("other")];

const lines = (scope: MemoryScope, ...all: ReadonlyArray<readonly [changedAt: number, by: ThreadId | null]>) =>
  all.map(([changedAt, threadId]) => ({ scope, changedAt, threadId }));
const last = (scope: MemoryScope, state: "Waiting" | "Working" | "Done" | "Failed", beganAt: number | null = 10) => ({
  place: scopeKey(scope),
  state,
  threadId: beganAt === null ? null : dream,
  beganAt,
});
const OLD = [1, null] as const;

it("finds places with some memories where Dream has never been", () => {
  const all = [...lines(PIER, OLD, OLD, OLD), ...lines(ZONE, OLD, OLD)];
  expect(changedPlaces(all, [])).toEqual([PIER]);
});

/** How many there are with one memory that was changed so. */
const pier = (...changed: Parameters<typeof lines>[1]) =>
  changedPlaces(lines(PIER, OLD, OLD, changed), [last(PIER, "Done")]).length;

it("leaves out those where nobody else has changed anything since", () => {
  expect(pier(9, other)).toBe(0);
  // Dream writes after it has begun.
  expect(pier(20, dream)).toBe(0);
  expect(pier(20, other)).toBe(1);
  expect(pier(20, null)).toBe(1);
});

it("asks for none twice, and tries one again that could not begin", () => {
  const all = lines(PIER, OLD, OLD, [20, other]);
  expect(changedPlaces(all, [last(PIER, "Waiting")])).toEqual([]);
  expect(changedPlaces(all, [last(PIER, "Working")])).toEqual([]);
  expect(changedPlaces(all, [last(PIER, "Failed", null)])).toEqual([PIER]);
});
