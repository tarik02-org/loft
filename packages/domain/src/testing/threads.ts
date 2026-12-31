import { ZoneId } from "../Zone.ts";
import { ModelId } from "../Model.ts";
import { ProjectId } from "../Project.ts";
import type { Project } from "../Project.ts";
import { ThreadId } from "../Thread.ts";
import type { Thread } from "../Thread.ts";

// Projects and threads with nothing special about them but what is given.

export const projectOf = (id: string, more: Partial<Project> = {}): Project => ({
  id: ProjectId.make(id),
  zoneId: ZoneId.make("a-zone"),
  parentId: null,
  name: `Title ${id}`,
  isNamed: false,
  settings: {},
  environmentIds: [],
  equipment: [],
  pin: null,
  settled: null,
  snoozedUntil: null,
  createdAt: 0,
  touchedAt: 0,
  reopenedAt: null,
  settlesOnlyByHand: false,
  ...more,
});

/** In a project of this name, unless it is said in which. */
export const threadOf = (id: string, more: Partial<Thread> = {}): Thread => ({
  id: ThreadId.make(id),
  projectId: ProjectId.make(id),
  title: `Title ${id}`,
  model: ModelId.make("m"),
  engine: null,
  effort: null,
  state: "idle",
  unread: false,
  parent: null,
  forkedFrom: null,
  startedBy: null,
  closedAt: null,
  createdAt: 0,
  updatedAt: 0,
  ...more,
});
