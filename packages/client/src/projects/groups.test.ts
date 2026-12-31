import { CallId } from "@loft/domain/CallId";
import { ProjectId } from "@loft/domain/Project";
import { groupsAmong } from "@loft/domain/projectTree";
import { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "vite-plus/test";

import { projectOf, threadOf } from "@loft/domain/testing/threads";

const thread = (id: string, projectId: string, parent?: string) =>
  threadOf(id, {
    projectId: ProjectId.make(projectId),
    parent: parent === undefined ? null : { threadId: ThreadId.make(parent), callId: CallId.make("c") },
  });

it("has the projects with several threads or others inside, and none that is a single thread, whatever its name", () => {
  const projects = [
    projectOf("tides", { name: "Tide tables" }),
    projectOf("harbour", { name: "Harbour office" }),
    projectOf("rooms", { name: "New rooms", parentId: ProjectId.make("harbour") }),
    projectOf("ferry", { name: "Ferry app" }),
    projectOf("locks", { name: "Canal locks" }),
    projectOf("buoys", { name: "Buoys" }),
    projectOf("garden", { name: "Garden", isNamed: true }),
  ];
  const threads = [
    thread("high water", "tides"),
    thread("reader", "tides", "high water"),
    thread("desks", "rooms"),
    thread("map", "ferry"),
    thread("fares", "ferry"),
    thread("watering", "garden"),
  ];
  // Of these the app has none itself, as nobody has looked at them for long.
  const older = [
    { projectId: ProjectId.make("locks"), count: 2 },
    { projectId: ProjectId.make("buoys"), count: 1 },
  ];
  expect(groupsAmong(projects, threads, older).map(({ name }) => name)).toEqual([
    "Canal locks",
    "Ferry app",
    "Harbour office",
  ]);
});
