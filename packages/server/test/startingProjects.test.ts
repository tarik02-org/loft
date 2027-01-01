import type { Line } from "@loft/domain/Permission";
import type { ProjectId } from "@loft/domain/Project";
import type { Settings } from "@loft/domain/Settings";
import { threadOf } from "@loft/domain/testing/threads";
import { ThreadId } from "@loft/domain/Thread";
import type { Thread } from "@loft/domain/Thread";
import type * as Tool from "@loft/engine/Tool";
import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";

import type { Place } from "../src/agent/Places.ts";
import { makeStartProject } from "../src/agent/startProject.ts";
import { WorkspaceFiles } from "../src/files/WorkspaceFiles.ts";
import { Folders } from "../src/folders/Folders.ts";
import { History } from "../src/history/History.ts";
import { ThreadStore } from "../src/history/ThreadStore.ts";
import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { Threads } from "../src/threads/Threads.ts";
import type { Start, LimitedStart } from "../src/threads/Threads.ts";
import { ThreadWakes } from "../src/threads/ThreadWakes.ts";
import { makeProjectsHere } from "./support/kits/projectsHere.ts";
import { ofOwn } from "./support/policies.ts";
import { nothingHandedOn } from "./support/nothingHandedOn.ts";
import { utf8 } from "./support/plain.ts";

const FREE = ofOwn("projects", "allow");
type Files = ReadonlyMap<string, { readonly text: string; readonly mode?: number; readonly size?: number }>;

interface Input {
  readonly files?: ReadonlyArray<string>;
  readonly environments?: ReadonlyArray<string>;
  readonly folders?: ReadonlyArray<{ readonly at: string; readonly path: string }>;
}

/** The files of the one who asks, by their full paths. */
const placeOf = (files: Files): Pick<Place, "filesAt" | "openFile"> => ({
  filesAt: (asked) => {
    const top = asked === "~" ? "/workspace" : new URL(asked, "file:///workspace/").pathname;
    const all = [...files].flatMap(([path, { text, mode = 0o644, size = text.length }]) =>
      path === top || path.startsWith(`${top}/`)
        ? [{ path: path.slice(top.length + 1), size, isExecutable: (mode & 0o100) !== 0 }]
        : [],
    );
    return Effect.succeed({ isFolder: !files.has(top), files: all, links: 0 });
  },
  openFile: (path) =>
    Effect.succeed({
      size: files.get(path)?.text.length ?? 0,
      read: () => Stream.make(utf8(files.get(path)?.text ?? "")),
    }),
});

/** An agent in a project, and the projects that it begins, whose agents only work until a test says that they rest. */
const makeStartsHere = Effect.fnUntraced(function* (settings: Settings = {}, ...lines: ReadonlyArray<Line>) {
  const here = yield* makeProjectsHere;
  const zoneId = yield* here.zone;
  const { id: projectId } = yield* here.project(zoneId, { name: "Meridian", settings });
  yield* here.sayPolicy({ _tag: "Project", projectId }, ...lines);
  const thread = yield* here.thread(projectId);
  const files = new Map<string, { readonly text: string; readonly mode?: number; readonly size?: number }>();
  const written = new Map<string, unknown>();
  const woken: Array<ThreadId> = [];
  let started: ReadonlyArray<Thread> = [];
  let isFull = false;
  const told: Array<string> = [];
  const outside = yield* Layer.build(
    Layer.mergeAll(
      nothingHandedOn,
      Layer.mock(History, {}),
      Layer.mock(ThreadStore, {
        meta: () => Effect.succeed(threadOf(thread.id, { projectId })),
        takePositions: () => Effect.succeed(0),
        startedBy: () => Effect.sync(() => started),
      }),
      Layer.mock(Threads, {
        start: (...[origin, input]: Start | LimitedStart) =>
          Effect.gen(function* () {
            if (origin !== "project") {
              return expect.unreachable();
            }
            const { by, title: name, environmentIds, prepare } = input;
            const project = yield* here.projects.create({ parentId: projectId, environmentIds, name });
            yield* prepare(project.id);
            const id = ThreadId.make(crypto.randomUUID());
            const one = threadOf(id, {
              projectId: project.id,
              title: name,
              startedBy: by,
              ...(isFull ? { queuedAt: 1 } : { state: "running" }),
            });
            started = [...started, one];
            return one;
          }),
      }),
      Layer.mock(ThreadWakes, { wake: (id) => Effect.sync(() => void woken.push(id)) }),
      Layer.mock(ThreadEvents, { publish: ({ _tag }) => Effect.sync(() => void told.push(_tag)) }),
      Layer.mock(WorkspaceFiles, {
        makeFolder: () => Effect.void,
        write: (id, path, bytes, { mode = 0o644 } = {}) =>
          Effect.sync(() => void written.set(`${id} ${path}`, [new TextDecoder().decode(bytes), mode])),
      }),
      Layer.mock(Folders, {
        wanted: (_id, { path }) =>
          Effect.succeed({ path, isThere: false, isRepository: false, isOther: false, home: "/home/mira" }),
        beginIn: () => Effect.void,
      }),
    ),
  );
  const context = Context.merge(here.context, outside);
  const { run } = yield* makeStartProject({
    thread,
    files: Effect.succeed(placeOf(files) as Place),
    forThread: () => Effect.succeed({ work: {}, inWords: undefined }),
  }).pipe(Effect.provideContext(context));
  const start = Effect.fnUntraced(function* (input: Input = {}, again?: Tool.ToolCall) {
    const call = again ?? {
      callId: yield* here.call,
      inScript: false,
      output: () => undefined,
      resumes: () => false,
    };
    const came = yield* Effect.result(run({ name: "Fix login", task: "Say done", ...input }, call));
    return {
      call,
      isError: Result.isFailure(came),
      text: Result.isFailure(came)
        ? came.failure.message
        : typeof came.success === "string"
          ? came.success
          : came.success.text,
    };
  });
  return {
    ...here,
    zoneId,
    projectId,
    thread,
    files,
    /** What a project was given, by its path there. */
    given: (id: ProjectId) =>
      Object.fromEntries(
        [...written].flatMap(([at, file]) => (at.startsWith(id) ? [[at.slice(id.length + 1), file]] : [])),
      ),
    woken,
    begun: Effect.sync(() => started),
    told,
    /** From now on they wait for their turn. */
    fill: Effect.sync(() => {
      isFull = true;
    }),
    start,
  };
});

it.effect("starts a project inside with files and a machine once the person agreed, and only once", () =>
  Effect.gen(function* () {
    const here = yield* makeStartsHere({ equipment: { "env/env-1": "on" } });
    const [env, usual] = [yield* here.environment(here.zoneId), yield* here.environment(here.zoneId)];
    yield* here.projects.equip(here.projectId, { attach: [env.id] });
    here.files.set("/workspace/kit/run.sh", { text: "echo hi", mode: 0o755 });
    here.files.set("/workspace/kit/notes/a.md", { text: "a" });
    here.files.set("/workspace/other", { text: "not asked for" });
    const waiting = yield* Effect.forkChild(here.start({ files: ["kit"], environments: [env.name] }), {
      startImmediately: true,
    });
    const [request] = yield* here.asked(here.thread.id);
    const before = yield* here.begun;
    yield* here.answer(request, { _tag: "Approved" });
    const { call, ...came } = yield* Fiber.join(waiting);
    // As after a restart, when nobody knows how far it got.
    const again = yield* here.start({ files: ["kit"], environments: [env.name] }, call);
    const [started, ...others] = yield* here.begun;
    const { id, projectId } = yield* Effect.fromNullishOr(started);
    expect(request?.ask).toMatchObject({
      _tag: "Approval",
      action: {
        kind: "project.start",
        target: "Meridian",
        detail: `Fix login\n\nWorks in: ${env.name}\n\nGets: kit\n\nSay done`,
      },
    });
    expect([before, others]).toEqual([[], []]);
    expect(came).toEqual({ isError: false, text: `Started, see loft:project/${projectId}` });
    expect(again).toMatchObject(came);
    // It may have been cut off before it was woken.
    expect(here.woken).toEqual([id, id]);
    const project = yield* here.projects.get(projectId);
    expect(project).toMatchObject({ parentId: here.projectId, name: "Fix login", isNamed: true });
    expect(new Set(project.environmentIds)).toEqual(new Set([env.id, usual.id]));
    expect(here.given(projectId)).toEqual({
      "/workspace/kit/run.sh": ["echo hi", 0o755],
      "/workspace/kit/notes/a.md": ["a", 0o644],
    });
  }),
);

it.effect(
  "hands over files by any path that names them, and those of the conversation to where they can be changed",
  () =>
    Effect.gen(function* () {
      const { files, start, begun, given } = yield* makeStartsHere({}, FREE);
      files.set("/workspace/plan.md", { text: "plan" });
      files.set("/attachments/noted.txt", { text: "noted" });
      yield* start({ files: ["~"] });
      yield* start({ files: ["../attachments/noted.txt", "plan.md"] });
      expect((yield* begun).map(({ projectId }) => given(projectId))).toEqual([
        { "/workspace/plan.md": ["plan", 0o644] },
        { "/workspace/noted.txt": ["noted", 0o644], "/workspace/plan.md": ["plan", 0o644] },
      ]);
    }),
);

it.effect("asks nobody about what cannot be, and says why", () =>
  Effect.gen(function* () {
    const here = yield* makeStartsHere();
    const [env, sandbox, elsewhere] = [
      yield* here.environment(here.zoneId),
      yield* here.sandbox(here.projectId, here.zoneId),
      yield* here.environment(here.zoneId),
    ];
    yield* here.projects.equip(here.projectId, { attach: [env.id, sandbox.id] });
    here.files.set("/workspace/film", { text: "", size: 50 * 1024 * 1024 + 1 });
    const wrong = yield* Effect.forEach(
      [
        { files: ["none"] },
        { files: ["film"] },
        { environments: [elsewhere.name] },
        // What was made for this project alone stays in it.
        { environments: [sandbox.name] },
        { folders: [{ at: env.name, path: "/gone" }] },
      ],
      (input) => here.start(input),
    );
    expect(wrong.map(({ text }) => text)).toEqual([
      "There are no files in none",
      "These are more than 50 MB together",
      `"${elsewhere.name}" cannot be handed over. There are: ${env.name}`,
      `"${sandbox.name}" cannot be handed over. There are: ${env.name}`,
      `There is no folder /gone at ${env.name}.`,
    ]);
    expect(wrong.every(({ isError }) => isError)).toBe(true);
    expect(yield* here.begun).toEqual([]);
  }),
);

it.effect("starts none where a rule says never", () =>
  Effect.gen(function* () {
    const { start, begun } = yield* makeStartsHere({}, ofOwn("projects", "never"));
    const { isError, text } = yield* start();
    expect(isError).toBe(true);
    expect(text).toContain("do not allow");
    expect(yield* begun).toEqual([]);
  }),
);

it.effect("says of one that waits for its turn that it begins by itself, and wakes nobody for it", () =>
  Effect.gen(function* () {
    const { start, begun, fill, told, woken } = yield* makeStartsHere({}, FREE);
    yield* fill;
    const { call, isError, text } = yield* start();
    const again = yield* start({}, call);
    expect(isError).toBe(false);
    expect(text).toContain("Started, see loft:project/");
    expect(text).toContain("begins by itself");
    expect(again.text).toBe(text);
    expect(yield* begun).toHaveLength(1);
    expect(woken).toEqual([]);
    expect(told).toEqual(["Queued", "Queued"]);
  }),
);
