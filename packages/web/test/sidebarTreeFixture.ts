import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { projectOf, threadOf } from "@loft/domain/testing/threads";
import { ZoneId } from "@loft/domain/Zone";

export const NOW = Date.now();
export const ZONE = ZoneId.make("personal");
export const LOFT = ProjectId.make("project-loft");
export const DEEP_L2 = ProjectId.make("project-l2");
export const DEEP_L3 = ProjectId.make("project-l3");
export const DEEP_L4 = ProjectId.make("project-l4");
export const ACTIVE = ProjectId.make("project-active");

export const ACTIVE_THREAD = ThreadId.make("active");
export const L2_THREAD = ThreadId.make("l2");
export const L3_THREAD = ThreadId.make("l3");
export const DEEP_L4_THREAD = ThreadId.make("l4");
export const INITIAL_THREADS = [ACTIVE_THREAD, L2_THREAD, L3_THREAD, DEEP_L4_THREAD] as const;

export const SETTLED_COUNT = 200;
export const TOP_SETTLED_COUNT = 35;

export function makeSidebarTreeFixture() {
  const projects = [
    projectOf(ACTIVE, { name: "active", isNamed: true, zoneId: ZONE, touchedAt: NOW - 1_000 }),
    projectOf(LOFT, { name: "Loft", isNamed: true, zoneId: ZONE, touchedAt: NOW - 2_000 }),
    projectOf(DEEP_L2, { name: "Sidebar", isNamed: true, parentId: LOFT, zoneId: ZONE, touchedAt: NOW - 3_000 }),
    projectOf(DEEP_L3, { name: "Tree", isNamed: true, parentId: DEEP_L2, zoneId: ZONE, touchedAt: NOW - 4_000 }),
    projectOf(DEEP_L4, { name: "l4", isNamed: true, parentId: DEEP_L3, zoneId: ZONE, touchedAt: NOW - 5_000 }),
  ];
  const threads = [
    threadOf(ACTIVE_THREAD, { projectId: ACTIVE, title: "active", updatedAt: NOW - 1_000 }),
    threadOf(L2_THREAD, { projectId: DEEP_L2, title: "l2", updatedAt: NOW - 3_000 }),
    threadOf(L3_THREAD, { projectId: DEEP_L3, title: "l3", updatedAt: NOW - 4_000 }),
    threadOf(DEEP_L4_THREAD, { projectId: DEEP_L4, title: "l4", updatedAt: NOW - 5_000, unread: true }),
  ];
  const hiddenThreads = new Map<ThreadId, ReturnType<typeof threadOf>>();
  const older = [];

  for (let i = 1; i <= SETTLED_COUNT; i += 1) {
    const id = ProjectId.make(`nested-settled-${i}`);
    const threadId = ThreadId.make(`nested-thread-${i}`);
    const time = NOW - (SETTLED_COUNT - i + 10) * 60_000;
    projects.push(
      projectOf(id, {
        name: `Nested task ${i}`,
        isNamed: false,
        parentId: LOFT,
        zoneId: ZONE,
        settled: true,
        touchedAt: time,
      }),
    );
    hiddenThreads.set(threadId, threadOf(threadId, { projectId: id, title: `Nested task ${i}`, updatedAt: time }));
    older.push({ projectId: id, count: 1, lastAt: time, leadsTo: threadId });
  }

  for (let i = 1; i <= TOP_SETTLED_COUNT; i += 1) {
    const id = ProjectId.make(`top-settled-${i}`);
    const threadId = ThreadId.make(`top-thread-${i}`);
    const time = NOW - (TOP_SETTLED_COUNT - i + 10) * 60_000;
    projects.push(
      projectOf(id, {
        name: `Top settled ${i}`,
        isNamed: false,
        zoneId: ZONE,
        settled: true,
        touchedAt: time,
      }),
    );
    hiddenThreads.set(threadId, threadOf(threadId, { projectId: id, title: `Top settled ${i}`, updatedAt: time }));
    older.push({ projectId: id, count: 1, lastAt: time, leadsTo: threadId });
  }

  return { projects, threads, hiddenThreads, older };
}
