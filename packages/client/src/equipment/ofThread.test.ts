import { EnvironmentId } from "@loft/domain/Environment";
import { InstanceRef } from "@loft/domain/Equipment";
import type { EquipmentWord } from "@loft/domain/Equipment";
import { CallId } from "@loft/domain/CallId";
import { ProjectId } from "@loft/domain/Project";
import type { Project } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import type { Thread } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import { expect, it } from "vite-plus/test";

import { allEnvironmentIds, withWords, wordsOf } from "#/equipment/ofThread.ts";

const word = (ref: string, isHere = true): EquipmentWord => ({ ref: InstanceRef.make(ref), isHere, by: "person" });
const environments = ["nimbus", "laptop"].map((name) => ({ id: EnvironmentId.make(name), name }));
const [nimbus, laptop] = environments.map(({ id }) => id);
const project = {
  id: ProjectId.make("site"),
  environmentIds: [EnvironmentId.make("nimbus")],
  equipment: [word("mcp/tracker"), word("skill/forms")],
};

it("goes by what is said for a thread before what is said for its project", () => {
  const own = [word("env/nimbus", false), word("env/laptop"), word("mcp/tracker", false), word("mcp/letters")];
  expect(withWords(project, own, environments)).toEqual({
    ...project,
    environmentIds: [laptop],
    equipment: [...own, word("skill/forms")],
  });
  expect(withWords(project, [], environments)).toBe(project);
});

const thread = (id: string, projectId: ProjectId, more: Partial<Thread>) =>
  // SAFETY: only these are looked at.
  ({ id: ThreadId.make(id), projectId, parent: null, startedBy: null, ...more }) as Thread;

it("has what the thread has that it was started from, but for environments of another project and what it has a word of its own for", () => {
  const zoneId = ZoneId.make("work");
  const known = environments.map(({ id, name }) => ({ id, name, zones: onlyIn(zoneId) }));
  const other = { id: EnvironmentId.make("theirs"), name: "theirs", zones: onlyIn(ZoneId.make("home")) };
  const site = { ...project, zoneId, environmentIds: [EnvironmentId.make("nimbus"), other.id] };
  const pier = { id: ProjectId.make("pier"), zoneId, environmentIds: [], equipment: [word("mcp/letters", false)] };
  const root = thread("root", site.id, { equipment: [word("mcp/letters"), word("skill/forms", false)] });
  const by = { threadId: root.id, callId: CallId.make("call"), isAwaited: false };
  const started = thread("started", pier.id, { startedBy: by, equipment: [word("env/laptop")] });
  const all = {
    threads: [root, started],
    // SAFETY: the same.
    projects: [site, pier] as unknown as ReadonlyArray<Project>,
    environments: [...known, other],
  };
  // Its project has sent the letters away, and the root the forms.
  expect(wordsOf(started, all)).toEqual([word("env/laptop"), word("mcp/tracker")]);
  expect(wordsOf(root, all)).toEqual(root.equipment);
});

it("has the environments of all threads where files and changes are, whatever one of them sent away", () => {
  const zoneId = ZoneId.make("work");
  const known = environments.map(({ id, name }) => ({ id, name, zones: onlyIn(zoneId) }));
  // SAFETY: only these are looked at.
  const site = { ...project, zoneId } as unknown as Project;
  // SAFETY: the same.
  const pier = { id: ProjectId.make("pier"), zoneId, environmentIds: [], equipment: [] } as unknown as Project;
  const root = thread("root", site.id, { equipment: [word("env/laptop"), word("mcp/letters")] });
  const started = (id: string, by = root, more: Partial<Thread> = {}) =>
    thread(id, pier.id, { startedBy: { threadId: by.id, callId: CallId.make("call"), isAwaited: false }, ...more });
  const of = (one: Project, ...threads: ReadonlyArray<Thread>) =>
    allEnvironmentIds(one, { threads: [root, ...threads], projects: [site, pier], environments: known });

  expect(of(site, thread("other", site.id, { equipment: [word("env/nimbus", false)] }))).toEqual([nimbus, laptop]);
  expect(of(pier)).toEqual([]);
  // Those of the thread that one was started from stay in the project of that.
  expect(of(pier, started("started"))).toEqual([]);
  const own = started("own", root, { equipment: [word("env/laptop")] });
  const beside = started("beside", own);
  expect(wordsOf(beside, { threads: [root, own, beside], projects: [site, pier], environments: known })).toEqual([
    word("env/laptop"),
    word("mcp/letters"),
    word("mcp/tracker"),
    word("skill/forms"),
  ]);
  const without = started("without", own, { equipment: [word("env/laptop", false)] });
  expect(of(pier, own, without)).toEqual([laptop]);
});
