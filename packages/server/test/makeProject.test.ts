// @module-tag database
import { query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { CallId } from "@loft/domain/CallId";
import type { ProjectId } from "@loft/domain/Project";
import type * as Thread from "@loft/domain/Thread";
import { ModelId } from "@loft/domain/Model";
import { waitForSome } from "@loft/domain/testing/waiting";
import { Caller } from "@loft/plugin/server/Caller";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import { ProjectSplits } from "@loft/plugin/server/ProjectSplits";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { Tools } from "@loft/plugin/server/Tools";
import { draftAt } from "@loft/plugin/host/viewValues";
import * as ByteSource from "@loft/utils/ByteSource";
import { describe, expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { deleteProject, removeForGood } from "../src/actions/deleteProject.ts";
import { makeProject, previewProject } from "../src/actions/makeProject.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { GoingCalls } from "../src/agent/GoingCalls.ts";
import { makeHeldCall } from "../src/agent/heldCall.ts";
import { pathsOf } from "../src/files/attachmentPaths.ts";
import { Attachments } from "../src/files/Attachments.ts";
import { WorkspaceFiles } from "../src/files/WorkspaceFiles.ts";
import { Folders } from "../src/folders/Folders.ts";
import { Projects } from "../src/projects/Projects.ts";
import { WHAT_BECOMES } from "../src/projects/splitRows.ts";
import { Terminals } from "../src/terminals/Terminals.ts";
import { Threads } from "../src/threads/Threads.ts";
import { environment, outcomeIn, say, settled, start, thread, unasked, zone } from "./support/loft/acting.ts";
import { LoftTest, LoftThatStops, onServer, startAnother } from "./support/loft/loftTest.ts";
import { call, linesIn, make, texts, untilMade, utf8 } from "./support/plain.ts";
import { childrenOf, itemsOf, lastPosition } from "./support/threads.ts";

/** Another thread there, which has answered its first message. */
const beside = Effect.fnUntraced(function* (
  projectId: ProjectId,
  text = "beside",
  attachmentIds: Thread.SendMessage["attachmentIds"] = [],
) {
  const created = yield* (yield* Threads).start("user", {
    place: { projectId },
    model: ModelId.make("demo/echo"),
    effort: null,
    message: { text, attachmentIds },
  });
  yield* (yield* AgentRunner).wake(created.id);
  yield* settled(created.id, 0);
  return created;
});
/** What is in the file of a project; nothing if it has none. */
const fileIn = Effect.fnUntraced(function* (id: ProjectId, path: string) {
  const read = yield* Effect.option((yield* WorkspaceFiles).read(id, path));
  return read._tag === "Some" ? new TextDecoder().decode(read.value) : undefined;
});
const picture = (name: string, content: string) =>
  Effect.flatMap(Attachments, (attachments) =>
    attachments.add({ name, mimeType: "text/plain", content: Stream.make(utf8(content)) }, null),
  );
const attached = (id: ProjectId) =>
  Effect.map(
    Effect.flatMap(Attachments, (attachments) => attachments.list(id)),
    (all) => new Map([...pathsOf(all)].map(([one, path]) => [path, one])),
  );
const projectOf = (id: Thread.ThreadId) =>
  Effect.map(
    Effect.flatMap(Threads, (threads) => threads.get(id)),
    ({ projectId }) => projectId,
  );

/** Has the agent say where it is, by a tool that it was given for the project as its session was opened. */
const whereIs = (id: Thread.ThreadId) => Effect.map(say(id, call("where", {})), texts);

const draftOf = (id: Thread.ThreadId) => draftAt(`thread ${id}`);
/** Why it cannot be one: before, and if it is wanted all the same. */
const why = (id: Thread.ThreadId) =>
  Effect.gen(function* () {
    const { problem } = yield* previewProject(id);
    const refusal = yield* Effect.flip(makeProject(id));
    return refusal._tag === "Rejected" && refusal.detail === problem ? problem : refusal;
  });

/** Once it rests with all its subagents, and has heard of them. */
const atRest = (id: Thread.ThreadId) =>
  waitForSome("the thread at rest with its subagents")(
    Effect.map(previewProject(id), ({ pausesRunning }) => (pausesRunning ? undefined : true)),
  );

/** Knows where agents are, and lets no thread go from a project that is called so. */
const REFUSED = "refused";
const mapPlugin = ServerPlugin.make({
  id: "map",
  name: "Map",
  description: "",
  layer: Layer.merge(
    ProjectSplits.addMade(
      Effect.map(
        SqlClient.SqlClient,
        (sql) =>
          ({ from }) =>
            Effect.flatMap(query(sql`SELECT 1 FROM projects WHERE id = ${from} AND name = ${REFUSED}`), (found) =>
              found.length > 0 ? Effect.die(new Error("Not this one")) : Effect.void,
            ),
      ),
    ),
    Tools.add({
      instructions: "",
      tools: [
        PluginTool.make({
          name: "where",
          knownAs: "where",
          description: "Says which project this is",
          input: Schema.Struct({}),
          category: "read",
          mayRepeat: true,
          run: () => Effect.map(Caller, ({ projectId }) => `Here is ${projectId}`),
        }),
      ],
    }),
  ),
});

layer(LoftTest({ plugins: [mapPlugin] }), { excludeTestServices: true, timeout: "1 minute" })(
  "a thread that becomes a project",
  (it) => {
    it.effect("is inside the one that it was in, with the same history, files, folders and environments", () =>
      Effect.gen(function* () {
        const [projects, folders, files] = [yield* Projects, yield* Folders, yield* WorkspaceFiles];
        const zoneId = (yield* zone).id;
        const env = yield* environment(zoneId);
        const { id: first, projectId: from } = yield* thread([env]);
        yield* projects.configure(from, { instructions: "Speak of tides." });
        yield* projects.update(from, { settlesOnlyByHand: true });
        yield* folders.add(from, { environmentId: env.id, path: env.cwd }, "person");
        yield* files.makeFolder(from, "/workspace/notes", { parents: true });
        yield* files.write(from, "/workspace/notes/tides.md", utf8("high at noon"));
        yield* files.link(from, "notes/tides.md", "/workspace/today.md");
        const its = yield* picture("list.txt", "of the group");
        const { id } = yield* beside(from, "look at it", [its.id]);
        const before = yield* itemsOf(id);
        const paths = yield* attached(from);
        const preview = yield* previewProject(id);

        const made = yield* makeProject(id);

        expect(preview).toEqual({ problem: null, pausesRunning: false, files: 2, sandboxes: [], hasGuests: false });
        expect(made).toMatchObject({ parentId: from, zoneId, environmentIds: [env.id], settlesOnlyByHand: true });
        expect(made.name).toBe((yield* (yield* Threads).get(id)).title);
        expect([yield* projectOf(first), yield* projectOf(id)]).toEqual([from, made.id]);
        expect(yield* itemsOf(id)).toEqual(before);
        const { settings } = yield* projects.equipped(made.id);
        expect(settings.instructions.map(({ value }) => value)).toContain("Speak of tides.");
        expect((yield* folders.list(made.id)).map(({ path }) => path)).toEqual([env.cwd]);
        expect((yield* folders.list(from)).map(({ path }) => path)).toEqual([env.cwd]);
        expect([yield* attached(from), yield* attached(made.id)]).toEqual([paths, paths]);

        yield* files.write(made.id, "/workspace/today.md", utf8("low at six"));
        expect(yield* fileIn(made.id, "/workspace/notes/tides.md")).toBe("low at six");
        expect(yield* fileIn(from, "/workspace/notes/tides.md")).toBe("high at noon");
      }),
    );

    it.effect("keeps its files once the project that it came from is gone", () =>
      Effect.gen(function* () {
        const [projects, attachments] = [yield* Projects, yield* Attachments];
        const { projectId: from } = yield* thread();
        const its = yield* picture("list.txt", "of the group");
        const { id } = yield* beside(from, "look at it", [its.id]);
        const { id: to } = yield* makeProject(id);
        yield* deleteProject(from, "keep");
        yield* removeForGood(from);
        expect((yield* projects.get(to)).parentId).toBeNull();
        expect((yield* attached(to)).get("/attachments/list.txt")).toBe(its.id);
        const bytes = yield* Stream.mkUint8Array(ByteSource.content(yield* attachments.open(its.id)));
        expect(new TextDecoder().decode(bytes)).toBe("of the group");
      }),
    );

    it.effect("has what hangs on it: what is half written, what it listens to and waits for, and its subagents", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const { id: first, projectId: from } = yield* thread();
        const { id } = yield* beside(from);
        yield* say(id, call("delegate", { title: "Tides", task: "Look at the tides" }));
        const [child] = yield* childrenOf(id);
        yield* atRest(id);
        const time = yield* now;
        for (const { tab, key } of [draftOf(first), draftOf(id)]) {
          yield* sql`
            INSERT INTO views (project_id, tab, key, value, changed_at) VALUES (${from}, ${tab}, ${key}, '"half"', ${time})
          `;
        }
        yield* sql`
          INSERT INTO subscriptions (thread_id, server, event, arguments, note, started_at, state_at, created_at)
          VALUES (${id}, 'Loft', 'thread.ended', '{"inside": true}', 'Look at it', ${time}, ${time}, ${time})
        `;
        for (const one of [first, id]) {
          yield* sql`
            INSERT INTO machine_waits (thread_id, project_id, provider, since) VALUES (${one}, ${from}, 'nimbus', ${time})
          `;
        }
        const { id: to } = yield* makeProject(id);
        const waits = yield* sql`
          SELECT thread_id::text AS id, project_id::text AS "projectId" FROM machine_waits
          WHERE thread_id IN (${first}, ${id})
        `;
        const drafts = yield* sql`SELECT project_id::text AS "projectId", key FROM views ORDER BY key`;
        const heard = yield* sql`SELECT arguments FROM subscriptions WHERE thread_id = ${id}`;
        expect(child && (yield* projectOf(child.id))).toBe(to);
        expect(new Set(drafts)).toEqual(
          new Set([
            { projectId: from, key: draftOf(first).key },
            { projectId: to, key: draftOf(id).key },
          ]),
        );
        expect(new Set(waits)).toEqual(
          new Set([
            { id: first, projectId: from },
            { id, projectId: to },
          ]),
        );
        // It goes on to hear of the threads that it heard of.
        expect(heard).toEqual([{ arguments: { inside: true, project: `loft:project/${from}` } }]);
      }),
    );

    it.effect("has its agent, whose session was open, work in the new project from then on", () =>
      Effect.gen(function* () {
        const { projectId: from } = yield* thread();
        const { id } = yield* beside(from);
        expect(yield* whereIs(id)).toContain(`Here is ${from}`);
        const { id: to } = yield* makeProject(id);
        expect(yield* whereIs(id)).toContain(`Here is ${to}`);
      }),
    );

    it.effect("is refused while it is alone or works for another one, and nothing is changed", () =>
      Effect.gen(function* () {
        const projects = yield* Projects;
        const env = yield* environment((yield* zone).id);
        const alone = yield* unasked();
        const { projectId: from } = yield* thread([env]);
        const { id } = yield* beside(from);
        yield* say(id, call("delegate", { title: "Tides", task: "Look at the tides" }));
        const [child] = yield* childrenOf(id);
        yield* atRest(id);
        const count = (yield* projects.list).length;
        expect(yield* why(alone.id)).toContain("alone in its project");
        expect(yield* why((yield* Effect.fromNullishOr(child)).id)).toContain("A subagent stays");
        expect([(yield* projects.list).length, yield* projectOf(id)]).toEqual([count, from]);
      }),
    );

    for (const withChild of [false, true]) {
      it.effect(`continues the same turn in the new project${withChild ? " with its working subagent" : ""}`, () =>
        Effect.gen(function* () {
          const env = yield* environment((yield* zone).id);
          const { projectId: from } = yield* thread([env]);
          const { id } = yield* beside(from);
          const position = yield* lastPosition(id);
          yield* Effect.addFinalizer(() =>
            Effect.orDie(Effect.all([make(`${env.cwd}/parent-go`), make(`${env.cwd}/child-go`)])),
          );

          const work = (name: string) =>
            [
              call("write", { at: "workspace", path: `/workspace/${name}`, content: name }),
              `$ echo on >> ${env.cwd}/${name}; ${untilMade(`${env.cwd}/${name}-go`)}`,
              call("where", {}),
            ].join("\nthen ");

          const task = withChild
            ? `${call("delegate", { title: "Tides", task: work("child") })}\nthen ${work("parent")}`
            : work("parent");
          yield* start(id, task);
          yield* linesIn(`${env.cwd}/parent`, 1);
          if (withChild) {
            yield* linesIn(`${env.cwd}/child`, 1);
          }

          expect(yield* previewProject(id)).toMatchObject({ problem: null, pausesRunning: true });
          const { id: to } = yield* makeProject(id);

          const agents = [
            { name: "parent", id, position },
            ...(yield* childrenOf(id)).map((child) => ({ name: "child", id: child.id, position: 0 })),
          ];
          expect(agents).toHaveLength(withChild ? 2 : 1);
          for (const agent of agents) {
            expect(yield* fileIn(to, `/workspace/${agent.name}`)).toBe(agent.name);
            yield* make(`${env.cwd}/${agent.name}-go`);
            const items = yield* settled(agent.id, agent.position);
            expect(texts(items).filter((text) => text.startsWith("Here is"))).toEqual([`Here is ${to}`]);
            expect(yield* linesIn(`${env.cwd}/${agent.name}`, 1)).toBe(1);
          }
        }),
      );
    }

    for (const reason of ["a background call cannot be interrupted", "the split rolls back"]) {
      it.effect(`continues in the original project when ${reason}`, () =>
        Effect.gen(function* () {
          const projects = yield* Projects;
          const env = yield* environment((yield* zone).id);
          const { projectId: from } = yield* thread([env]);
          const { id } = yield* beside(from);
          const count = (yield* projects.list).length;
          const position = yield* lastPosition(id);
          yield* Effect.addFinalizer(() => Effect.orDie(make(`${env.cwd}/go`)));
          yield* start(id, `$ echo on >> ${env.cwd}/log; ${untilMade(`${env.cwd}/go`)}\nthen ${call("where", {})}`);
          yield* linesIn(`${env.cwd}/log`, 1);

          if (reason === "the split rolls back") {
            yield* projects.update(from, { name: REFUSED });
            expect(Exit.hasDies(yield* Effect.exit(makeProject(id)))).toBe(true);
          } else {
            const going = yield* GoingCalls;
            const held = makeHeldCall({
              callId: CallId.make("held"),
              name: "edit",
              input: {},
              isLeavable: true,
              since: 0,
              calls: () => [],
            });
            held.holds.add(() => {});
            going.add(id, held);
            const refusal = yield* Effect.flip(makeProject(id));
            going.remove(id, held.callId);
            expect(refusal).toMatchObject({
              reason: { _tag: "InUse" },
              detail: expect.stringContaining("can't be interrupted"),
            });
          }

          yield* make(`${env.cwd}/go`);
          expect([(yield* projects.list).length, yield* projectOf(id)]).toEqual([count, from]);
          expect(texts(yield* settled(id, position))).toContain(`Here is ${from}`);
        }),
      );
    }

    it.effect("says of each table with rows of a project what becomes of them", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const tables = yield* sql<{ readonly name: string }>`
          SELECT table_name AS name FROM information_schema.columns
          WHERE table_schema = current_schema() AND column_name = 'project_id' ORDER BY 1
        `;
        expect(Object.keys(WHAT_BECOMES).toSorted()).toEqual(tables.map(({ name }) => name).toSorted());
      }),
    );
  },
);

class Second extends Context.Service<Second, Effect.Success<ReturnType<typeof startAnother>>>()("test/Second") {}

// What goes on in a server while its thread moves is known to that server alone.
const options = { plugins: [mapPlugin] };
layer(Layer.provideMerge(Layer.effect(Second, startAnother(options)), LoftThatStops(options)), {
  excludeTestServices: true,
  timeout: "1 minute",
})("a thread that becomes a project", (it) => {
  describe("while something is open", () => {
    it.effect("takes along a script that its agent went on without, which then is there", () =>
      onServer(
        Effect.gen(function* () {
          const env = yield* environment((yield* zone).id);
          const { projectId: from } = yield* thread([env]);
          const { id } = yield* beside(from);
          const command = `echo on >> ${env.cwd}/log; ${untilMade(`${env.cwd}/go`)}; echo tested`;
          const code = `
            const { output } = await tools.bash(${JSON.stringify({ at: env.name, command })});
            return output + await tools.where({});
          `;
          yield* start(id, call("codemode", { code, background: true }));
          yield* linesIn(`${env.cwd}/log`, 1);
          yield* waitForSome("the agent at rest beside its script")(
            Effect.map((yield* Threads).get(id), ({ state, leftCalls }) =>
              state === "idle" && leftCalls !== undefined ? true : undefined,
            ),
          );
          const { id: to } = yield* makeProject(id);
          yield* make(`${env.cwd}/go`);
          const { text } = yield* outcomeIn(id);
          expect(text).toContain("tested");
          expect(text).toContain(`Here is ${to}`);
          expect(yield* linesIn(`${env.cwd}/log`, 1)).toBe(1);
          const commands = yield* (yield* Terminals).commands({ id });
          expect(commands.map(({ projectId }) => projectId)).toEqual([to]);
        }),
      ),
    );

    it.effect("is moved by one server while the other one has it, and goes on in the new project there", () =>
      onServer(
        Effect.gen(function* () {
          const { projectId: from } = yield* thread();
          const { id } = yield* beside(from);
          expect(yield* whereIs(id)).toContain(`Here is ${from}`);
          const { id: to } = yield* Effect.flatMap(Second, ({ run }) => run(makeProject(id)));
          expect(yield* whereIs(id)).toContain(`Here is ${to}`);
        }),
      ),
    );
  });
});
