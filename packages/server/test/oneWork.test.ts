// @module-tag database
import { ENV, InstanceRef, refOf } from "@loft/domain/Equipment";
import { mentionHref } from "@loft/domain/Mention";
import type { ProjectId } from "@loft/domain/Project";
import type { Thread, ThreadId } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { makeProject } from "../src/actions/makeProject.ts";
import { GivenCredentials } from "../src/credentials/GivenCredentials.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Threads } from "../src/threads/Threads.ts";
import { environment, quiet, say, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { kettlePlugin } from "./support/kits/kettle.ts";
import { call } from "./support/plain.ts";
import { ofOwn, projectSays } from "./support/policies.ts";
import { projectIn, startedBy } from "./support/threads.ts";

// A work is the thread that a person began, and all that was started from it, wherever that is.

/** One in a project that the agent of a thread has started. */
const startedFrom = Effect.fnUntraced(function* ({ id }: Pick<Thread, "id">, projectId: ProjectId) {
  const project = mentionHref({ kind: "project", id: projectId });
  yield* say(id, call("start_thread", { title: "Beside", task: "test", project, wait: false }));
  const children = yield* startedBy(id);
  const found = yield* Effect.fromNullishOr(children.find((child) => child.projectId === projectId));
  yield* quiet(found.id, 0);
  return found;
});
const inTwoProjects = Effect.gen(function* () {
  const { id: zoneId } = yield* zone;
  const [harbour, pier] = [yield* projectIn(zoneId, { name: "Harbour" }), yield* projectIn(zoneId, { name: "Pier" })];
  const root = yield* thread([], harbour.id);
  yield* projectSays(root.projectId, ofOwn("thread.send", "allow", pier.id));
  return { zoneId, harbour, pier, root, child: yield* startedFrom(root, pier.id) };
});
layer(LoftTest({ plugins: [kettlePlugin] }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect(
    "has no environment of the thread in another project that it was started from, and those of one beside it",
    () =>
      Effect.gen(function* () {
        const { zoneId, root, child } = yield* inTwoProjects;
        const projects = yield* Projects;
        const [ofThread, ofProject] = [yield* environment(zoneId), yield* environment(zoneId)];
        const bring = (environmentId: typeof ofThread.id, threadId?: ThreadId) =>
          projects.bring(root.projectId, { by: "person", threadId, environmentIds: [environmentId] });
        yield* bring(ofThread.id, root.id);
        yield* bring(ofProject.id);
        const namesFor = (whose: ThreadId | "any") =>
          Effect.map(projects.equipped(child.projectId, whose), ({ environments }) =>
            environments.map(({ name }) => name),
          );
        expect(yield* namesFor(child.id)).toEqual([]);
        expect(yield* namesFor("any")).toEqual([]);

        const beside = yield* startedFrom(root, root.projectId);
        const besides = Effect.map(projects.equipped(beside.projectId, beside.id), ({ environments }) =>
          environments.map(({ id }) => id),
        );
        expect(new Set(yield* besides)).toEqual(new Set([ofThread.id, ofProject.id]));
        yield* projects.sendAway(beside.projectId, InstanceRef.make(refOf(ENV, ofThread.name)), beside.id);
        expect(yield* besides).toEqual([ofProject.id]);
        // What it sends away is still there for the one that it was started from.
        expect((yield* projects.equipped(root.projectId, root.id)).environments).toHaveLength(2);
      }),
  );

  it.effect("keeps its environments as it or the one that it was started from becomes a project of its own", () =>
    Effect.gen(function* () {
      const { zoneId, root } = yield* inTwoProjects;
      const projects = yield* Projects;
      const [kept, away, gone] = [yield* environment(zoneId), yield* environment(zoneId), yield* environment(zoneId)];
      const one = yield* startedFrom(root, root.projectId);
      yield* say(root.id, call("start_thread", { title: "Another", task: "test", wait: false }));
      const other = yield* Effect.fromNullishOr((yield* startedBy(root.id)).find(({ title }) => title === "Another"));
      yield* quiet(other.id, 0);
      yield* projects.bring(root.projectId, {
        by: "person",
        threadId: root.id,
        environmentIds: [kept.id, away.id, gone.id],
      });
      const sendAway = ({ name }: typeof away, threadId?: ThreadId) =>
        projects.sendAway(root.projectId, InstanceRef.make(refOf(ENV, name)), threadId);
      yield* sendAway(away, one.id);
      // For all of the project: only the thread that has a word of its own keeps it.
      yield* sendAway(gone);
      const has = Effect.forEach([root, one, other], ({ id }) =>
        Effect.gen(function* () {
          const { projectId } = yield* (yield* Threads).get(id);
          const { environments } = yield* projects.equipped(projectId, id);
          return new Set(environments.map((here) => here.id));
        }),
      );
      const before = [new Set([kept.id, away.id, gone.id]), new Set([kept.id]), new Set([kept.id, away.id])];
      expect(yield* has).toEqual(before);
      for (const { id } of [one, root]) {
        const { id: own } = yield* makeProject(id);
        expect((yield* (yield* Threads).get(id)).projectId).toBe(own);
        expect(yield* has).toEqual(before);
      }
    }),
  );

  it.effect("has the credentials that the person gave to the thread that it was started from", () =>
    Effect.gen(function* () {
      const { root, child } = yield* inTwoProjects;
      const credential = {
        _tag: "New",
        name: `work-${root.id.slice(0, 8)}`,
        value: { _tag: "Secret", value: "a value" },
        zones: null,
      } as const;
      yield* (yield* Threads).enqueue(root.id, { source: "user", text: "with this", credentials: [credential] });
      yield* say(root.id, "?");
      const given = yield* GivenCredentials;
      expect([...(yield* given.here(child.id))]).toEqual([`loft/${credential.name}`]);
    }),
  );
});
