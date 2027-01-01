// @module-tag database
import { ModelId } from "@loft/domain/Model";
import { waitUntil } from "@loft/domain/testing/waiting";
import type * as Thread from "@loft/domain/Thread";
import { answerIn } from "@loft/domain/ToolFacts";
import { onlyIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { Threads } from "../src/threads/Threads.ts";
import { WorkspaceFiles } from "../src/files/WorkspaceFiles.ts";
import { environment, quiet, say, settled, start, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { call, resultOf, texts } from "./support/plain.ts";
import { childrenOf, itemsOf } from "./support/threads.ts";

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/** What a call of a tool answers with. */
const use = (id: Thread.ThreadId, name: string, input: Record<string, unknown>) =>
  Effect.map(say(id, call(name, input)), (items) => resultOf(items)?.text);

// What becomes of the files themselves is in `workspaceFiles.test.ts`.
layer(LoftThatStops(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("gives a thread without a machine files that last", () =>
    Effect.gen(function* () {
      const { id } = yield* onServer(thread());
      const before = yield* onServer(
        Effect.gen(function* () {
          yield* use(id, "bash", { command: "mkdir -p notes && echo 'one two' > notes/a.txt" });
          yield* use(id, "edit", { path: "notes/a.txt", edits: [{ oldText: "two", newText: "three" }] });
          yield* use(id, "write", { path: "~/deep/er/b.json", content: '{"n":[1,2,3]}' });
          return yield* use(id, "bash", { command: "cat notes/a.txt; jq '.n|add' ~/deep/er/b.json" });
        }),
      );
      expect(before).toBe("one three\n6");
      yield* restart();
      const after = yield* onServer(
        Effect.gen(function* () {
          return [
            yield* use(id, "read", { path: "/workspace/notes/a.txt" }),
            yield* use(id, "bash", { command: "jq '.n|add' b.json", cwd: "~/deep/er" }),
            yield* use(id, "bash", { command: "echo partly; echo wrong >&2; exit 4" }),
          ];
        }),
      );
      expect(after).toEqual(["one three\n", "6", "partly\nwrong\n\nExit code 4"]);
    }),
  );

  it.effect("tells what a file and a command gave from what is said to the agent of it", () =>
    onServer(
      Effect.gen(function* () {
        const { id } = yield* thread();
        yield* use(id, "write", { path: "a.txt", content: "one\ntwo\nthree\nfour\n" });
        const [file, failed, silent] = [
          resultOf(yield* say(id, call("read", { path: "a.txt", offset: 2, limit: 2 }))),
          resultOf(yield* say(id, call("bash", { command: "echo wrong; exit 4" }))),
          resultOf(yield* say(id, call("bash", { command: "true" }))),
        ];
        // The agent reads that there is more.
        expect(file?.text).toMatch(/^two\nthree\n[^]*offset=4/);
        expect(file && answerIn(file.text, file).trimEnd()).toBe("two\nthree");
        expect(failed).toMatchObject({ isError: true, exitCode: 4, answer: { start: 0, end: 5 } });
        expect(silent).toMatchObject({ isError: false, exitCode: 0, answer: { start: 0, end: 0 } });
      }),
    ),
  );

  it.effect("shares them with subagents and threads beside, and with nobody else", () =>
    onServer(
      Effect.gen(function* () {
        const { id, projectId } = yield* thread();
        yield* use(id, "bash", { command: "echo from-parent > given.txt" });
        yield* start(id, `& ${call("bash", { command: "cat given.txt; echo from-child > back.txt" })}`);
        const items = yield* quiet(id, 1);
        const beside = yield* (yield* Threads).start("user", {
          place: { projectId },
          model: ModelId.make("demo/echo"),
          effort: null,
          message: { text: "$ cat back.txt", attachmentIds: [] },
        });
        yield* (yield* AgentRunner).wake(beside.id);
        const [, other] = [yield* settled(beside.id, 0), yield* thread()];
        const child = (yield* childrenOf(id))[0];
        const seen = {
          child: texts(yield* itemsOf(child?.id ?? id)),
          reports: items.length,
          beside: texts(yield* itemsOf(beside.id)),
          other: yield* use(other.id, "bash", { command: "ls /workspace" }),
        };
        expect(seen.child.join("\n")).toContain("from-parent");
        expect(seen.beside.join("\n")).toContain("from-child");
        expect(seen.other).toBe("(no output)");
      }),
    ),
  );

  it.effect("copies between them and a machine, and works on the machine when nothing says where", () =>
    onServer(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const env = yield* environment((yield* zone).id);
        const { id } = yield* thread([env]);
        const bytes = Uint8Array.from({ length: 70_000 }, (_, index) => (index * 7) % 256);
        yield* fs.writeFile(`${env.cwd}/in.bin`, bytes);
        yield* use(id, "copy", {
          from: { at: env.name, path: `${env.cwd}/in.bin` },
          to: { at: "workspace", path: "data/" },
        });
        yield* use(id, "bash", { at: "workspace", command: "tar czf out.tgz data" });
        yield* use(id, "copy", {
          from: { at: "workspace", path: "~/out.tgz" },
          to: { at: env.name, path: `${env.cwd}/out.tgz` },
        });
        yield* use(id, "bash", { command: `cd ${env.cwd} && mkdir x && tar xzf out.tgz -C x` });
        const seen = {
          same: Buffer.compare(yield* fs.readFile(`${env.cwd}/x/data/in.bin`), bytes),
          machine: yield* use(id, "bash", { command: "test -e /workspace && echo kept || echo machine" }),
        };
        expect(seen).toEqual({ same: 0, machine: "machine" });
      }),
    ),
  );

  it.effect("does not run a command again that the server's end cut off", () =>
    Effect.gen(function* () {
      const { id, projectId } = yield* onServer(thread());
      yield* onServer(
        Effect.gen(function* () {
          yield* start(id, call("bash", { command: "echo ran >> log; sleep 60; echo late >> log" }));
          const files = yield* WorkspaceFiles;
          yield* files.read(projectId, "/workspace/log").pipe(
            Effect.eventually,
            waitUntil("the script to write its first line", (bytes) => bytes.length > 0),
          );
        }),
      );
      yield* restart();
      const { answer, log } = yield* onServer(
        Effect.gen(function* () {
          const items = yield* quiet(id, 0);
          return {
            answer: resultOf(items)?.text,
            log: yield* (yield* WorkspaceFiles).read(projectId, "/workspace/log"),
          };
        }),
      );
      expect(text(log)).toBe("ran\n");
      expect(answer).toContain("The server stopped while this ran");
    }),
  );

  it.effect("lets no environment have the name that agents call them by", () =>
    onServer(
      Effect.gen(function* () {
        const { createEnvironment } = yield* Catalog;
        const zones = onlyIn((yield* zone).id);
        const refused = yield* Effect.flip(createEnvironment({ name: "workspace", target: { _tag: "Local" }, zones }));
        expect(refused).toMatchObject({ _tag: "Rejected", reason: { _tag: "NameTaken" } });
      }),
    ),
  );
});
