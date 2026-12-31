import { Settings } from "@loft/domain/Settings";
import * as Schema from "effect/Schema";
import { ProjectId } from "@loft/domain/Project";
import type { Project } from "@loft/domain/Project";
import { DAY } from "@loft/domain/settling";
import { projectOf } from "@loft/domain/testing/threads";
import { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "@effect/vitest";

import { settledProjects, settlingProjects } from "./settledProjects.ts";

const NOW = 100 * DAY;
const HOUR = 3_600_000;
const [whole, part] = [ProjectId.make("whole"), ProjectId.make("part")];
const quiet = { touchedAt: NOW - 3 * HOUR };
type Known = Parameters<typeof settledProjects>[0];
const threadIn = (projectId: ProjectId, more: Partial<Known["threads"][number]> = {}): Known["threads"][number] => ({
  id: ThreadId.make(`of ${projectId}`),
  projectId,
  parentId: null,
  closedAt: null,
  reopenedAt: null,
  isKeptOpen: false,
  updatedAt: NOW - 3 * HOUR,
  goesOn: false,
  needsPerson: false,
  asks: false,
  hasFailed: false,
  ...more,
});
/** Both are done since two hours, one inside of the other. */
const settled = ({
  settings = {},
  threads = [],
  ofPart = {},
}: Partial<Pick<Known, "settings" | "threads">> & { readonly ofPart?: Partial<Project> } = {}) => [
  ...settledProjects(
    {
      projects: [projectOf("whole", quiet), projectOf("part", { ...quiet, parentId: whole, ...ofPart })],
      zones: [],
      settings,
      threads,
      outcomes: [whole, part].map((projectId) => ({
        _tag: "Done" as const,
        projectId,
        at: NOW - 2 * HOUR,
        because: "#1 merged",
      })),
    },
    NOW,
  ),
];

// What holds one up is in `settling.test.ts` and in the app's `threadList.test.ts`. This is what the server makes of its rows.
it("settles projects by what their work has come to, unless a thread is in the way or a setting says not to", () => {
  const thread = threadIn(part);
  expect(settled({ threads: [thread] })).toEqual([whole, part]);
  expect(settled({ threads: [{ ...thread, asks: true }] })).toEqual([]);
  expect(settled({ threads: [{ ...thread, hasFailed: true }] })).toEqual([]);
  expect(settled({ threads: [{ ...thread, isKeptOpen: true }] })).toEqual([]);
  expect(settled({ threads: [{ ...thread, goesOn: true }] })).toEqual([]);
  expect(settled({ threads: [{ ...thread, updatedAt: NOW - 1 }] })).toEqual([]);
  expect(settled({ threads: [{ ...thread, projectId: whole, asks: true }] })).toEqual([part]);
  expect(settled({ settings: { settleWhenDone: false } })).toEqual([]);
  expect(settled({ settings: { settleDoneAfterHours: 24 } })).toEqual([]);
  expect(settled({ settings: { settleDoneAfterHours: 0 }, threads: [{ ...thread, updatedAt: NOW }] })).toEqual([
    whole,
    part,
  ]);
  expect(settled({ ofPart: { settlesOnlyByHand: true } })).toEqual([]);
  expect(settled({ ofPart: { settlesOnlyByHand: true, settled: true } })).toEqual([whole, part]);
});

it("does not settle one for its age that nothing was ever in, but one that is left with settled ones", () => {
  const made = { createdAt: NOW - 30 * DAY, touchedAt: NOW - 30 * DAY };
  const settledOf = (...projects: ReadonlyArray<Project>) => [
    ...settledProjects({ projects, zones: [], settings: {}, threads: [], outcomes: [] }, NOW),
  ];
  expect(settledOf(projectOf("whole", made))).toEqual([]);
  const inside = projectOf("part", { ...made, parentId: whole, settled: true });
  expect(settledOf(projectOf("whole", made), inside)).toEqual([whole, part]);
});

const shared = (projectId: ProjectId, other: ProjectId): Known["outcomes"][number] => ({
  _tag: "NotYet",
  projectId,
  because: "commits not pushed",
  usedBy: [other],
});

it("is not held by a sandbox that another project works in too, as long as that one is open", () => {
  const settledWith = (ofPart: Partial<Project>, more: Known["outcomes"] = []) => [
    ...settledProjects(
      {
        projects: [projectOf("whole", quiet), projectOf("part", { ...quiet, ...ofPart })],
        zones: [],
        settings: {},
        threads: [],
        outcomes: [
          ...[whole, part].map((projectId) => ({
            _tag: "Done" as const,
            projectId,
            at: NOW - 2 * HOUR,
            because: "#1 merged",
          })),
          shared(whole, part),
          ...more,
        ],
      },
      NOW,
    ),
  ];
  expect(settledWith({ settled: false })).toEqual([whole]);
  // Nobody would be left who keeps it.
  expect(settledWith({})).toEqual([part]);
  expect(settledWith({}, [shared(part, whole)])).toEqual([]);
});

it("has what a person settles as the app does: not while it needs them, and whatever is pinned inside", () => {
  const byHand = projectOf("whole", { touchedAt: NOW, settled: true });
  const settledOf = (inside: Partial<Project>, needsPerson = false) => [
    ...settledProjects(
      {
        projects: [byHand, projectOf("part", { touchedAt: NOW, parentId: whole, ...inside })],
        zones: [],
        settings: {},
        threads: [threadIn(whole, { updatedAt: NOW, goesOn: needsPerson, needsPerson })],
        outcomes: [],
      },
      NOW,
    ),
  ];
  expect(settledOf({ settled: true })).toEqual([whole, part]);
  expect(settledOf({ settled: true }, true)).toEqual([part]);
  expect(settledOf({})).toEqual([]);
  expect(settledOf({ pin: 1 })).toEqual([whole]);
  expect(settledOf({ snoozedUntil: NOW + HOUR })).toEqual([whole]);
});

it("goes by what threads have come to themselves: one that settled holds nothing up, and with the last one all is done", () => {
  const settledOf = (threads: Known["threads"], outcomes: Known["outcomes"] = []) => [
    ...settledProjects({ projects: [projectOf("whole", quiet)], zones: [], settings: {}, threads, outcomes }, NOW),
  ];
  const [one, two] = [ThreadId.make("one"), ThreadId.make("two")];
  const failed = threadIn(whole, { id: one, hasFailed: true, updatedAt: NOW - 8 * DAY });
  const other = threadIn(whole, { id: two });
  const done = { _tag: "Done" as const, projectId: whole, at: NOW - 2 * HOUR, because: "#1 merged" };
  expect(settledOf([failed, other], [done])).toEqual([whole]);
  expect(settledOf([{ ...failed, updatedAt: NOW - DAY }, other], [done])).toEqual([]);
  // What is said of a thread says nothing of its project.
  expect(settledOf([other], [{ ...done, threadId: two }])).toEqual([]);
  const closed = (at: number) => [threadIn(whole, { id: one, closedAt: NOW - DAY }), { ...other, closedAt: at }];
  expect(settledOf(closed(NOW - 2 * HOUR))).toEqual([whole]);
  expect(settledOf(closed(NOW - 1))).toEqual([]);
  expect(settledOf([...closed(NOW - 2 * HOUR), threadIn(whole)])).toEqual([]);
});

const decodeSettings = Schema.decodeSync(Settings);
it("waits five minutes from the last word even if the merge was earlier", () => {
  const settings = decodeSettings({ settleDoneAfterHours: 5 / 60 });
  const at = NOW - 5 * 60_000;
  const after = (updatedAt: number) => settled({ settings, threads: [threadIn(part, { updatedAt })] });
  expect(after(at + 1)).toEqual([]);
  expect(after(at)).toEqual([whole, part]);
});

it("checks only when the sandbox alone holds up the work and keeps the original deadline", () => {
  const done = { _tag: "Done" as const, projectId: whole, at: NOW, because: "#1 merged" };
  const check = { _tag: "NotYet" as const, projectId: whole, because: "unknown", uncheckedSandbox: "box" };
  const when = (outcomes: Known["outcomes"], now = NOW, goesOn = false) =>
    settlingProjects(
      {
        projects: [projectOf("whole", quiet)],
        zones: [],
        settings: { settleDoneAfterHours: 3 / 60 },
        threads: [threadIn(whole, { goesOn })],
        outcomes,
      },
      now,
    );
  expect([...when([check]).check]).toEqual([]);
  expect([...when([done, check], NOW, true).check]).toEqual([]);
  expect([...when([done, check, { ...check, uncheckedSandbox: "second" }]).check]).toEqual(["box", "second"]);
  expect([...when([done, check, { _tag: "NotYet", projectId: whole, because: "planned" }]).check]).toEqual([]);
  const at = NOW + 180_000;
  expect(when([done]).next).toBe(at);
  expect([...when([done], at - 1).byOutcome]).toEqual([]);
  expect([...when([done], at).byOutcome]).toEqual([[whole, NOW]]);
  expect([...when([done, check], at).byOutcome]).toEqual([]);
});
