// @module-tag database
import { CredentialRef, OWN_STORE } from "@loft/domain/Credential";
import { McpServerName } from "@loft/domain/McpServer";
import { ModelId } from "@loft/domain/Model";
import type { Answer } from "@loft/domain/Request";
import type * as Thread from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Redacted from "effect/Redacted";

import { Requests } from "../src/access/Requests.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Credentials } from "../src/credentials/Credentials.ts";
import { History } from "../src/history/History.ts";
import { McpRegistry } from "../src/mcp/McpRegistry.ts";
import { Terminals } from "../src/terminals/Terminals.ts";
import { Threads } from "../src/threads/Threads.ts";
import { askedFor, environment, quiet, say, settled, start, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { ofTools, projectSays } from "./support/policies.ts";
import { childrenOf, lastPosition } from "./support/threads.ts";

// The whole way of an agent that develops an MCP server: it connects it, calls it, changes it and connects it again.

const { pathname } = new URL(import.meta.resolve("@loft/mcp/testing/program"));
const SERVER = `"${process.execPath}" "${pathname}"`;
const YES: Answer = { _tag: "Approved" };

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })("an agent that connects MCP servers", (it) => {
  const workplace = Effect.gen(function* () {
    const { id: zoneId } = yield* zone;
    const env = yield* environment(zoneId);
    const created = yield* thread([env]);
    const { id } = created;
    const does = Effect.fnUntraced(function* (name: string, given: Record<string, unknown> = {}) {
      return resultOf(yield* say(id, call(name, given))) ?? (yield* Effect.die(new Error(`Nothing came of ${name}`)));
    });
    return {
      env,
      id,
      zoneId,
      created,
      does,
      connect: (given: Record<string, unknown>) => does("connect_mcp", { name: "tides", ...given }),
      /** Has it do something that the person is asked about, and answers. */
      asked: Effect.fnUntraced(function* (name: string, given: Record<string, unknown>, answer: Answer = YES) {
        const position = yield* lastPosition(id);
        const request = yield* askedFor(id, call(name, given));
        yield* (yield* Requests).answer(request.id, answer);
        return { ask: request.ask, result: resultOf(yield* settled(id, position)) };
      }),
    };
  });
  const level = Effect.fnUntraced(function* (id: Thread.ThreadId, to: string) {
    yield* (yield* Threads).update(id, { level: to } as Thread.UpdateThread);
  });
  const logOf = Effect.fnUntraced(function* (of: Pick<Thread.Thread, "id">) {
    const terminals = yield* Terminals;
    const found = (yield* terminals.commands(of)).find(({ title }) => title === "tides (MCP)");
    return found === undefined ? undefined : { ...found, text: yield* terminals.text(found.id) };
  });

  it.effect("has its tools at the next step, sees what it prints, and connects it anew by its name", () =>
    Effect.gen(function* () {
      const { env, created, does, connect } = yield* workplace;
      const said = yield* connect({ command: SERVER, folder: env.cwd, variables: { TIDE: "high" } });
      expect(said.text).toContain("`tides` is connected: Tides 1.0.0, protocol 2026-07-28, with tools.");
      expect(said.text).toContain("- `tides__where` (read): Where it runs, and with what.");
      expect(said.text).toContain("- `tides__quit` (write): it has no description");
      const first = yield* does("tides__where");
      expect(first.text).toContain('"TIDE":"high"');
      const log = yield* logOf(created);
      expect(log).toMatchObject({ state: "running" });
      expect(log?.text).toContain("It begins");
      expect(log?.text).toContain("this came on stdout, where only messages belong: Listening");
      expect((yield* does("see_terminal")).text).toContain("It begins");
      yield* connect({});
      const second = yield* does("tides__where");
      expect(second.text).toContain('"TIDE":"high"');
      expect(second.text).not.toBe(first.text);
      yield* connect({ end: true });
      expect((yield* does("tides__where")).isError).toBe(true);
    }),
  );

  it.effect("hears what is wrong with one that does not begin, and mends it", () =>
    Effect.gen(function* () {
      const { env, does, connect } = yield* workplace;
      const fs = yield* FileSystem.FileSystem;
      yield* fs.writeFileString(`${env.cwd}/serve.sh`, "echo no tide table >&2; exit 4\n");
      const broken = yield* connect({ command: "bash serve.sh", folder: env.cwd });
      expect(broken).toMatchObject({ isError: true });
      expect(broken.text).toContain("it ended with exit code 4, and said last: no tide table");
      yield* fs.writeFileString(`${env.cwd}/serve.sh`, `exec ${SERVER}\n`);
      expect((yield* connect({})).isError).toBe(false);
      expect((yield* does("tides__where")).isError).toBe(false);
    }),
  );

  it.effect("goes by the lines for commands there: asked on Ask for it and for a call, and not at all on Read", () =>
    Effect.gen(function* () {
      const { env, id, asked, connect, does } = yield* workplace;
      yield* level(id, "ask");
      const connected = yield* asked("connect_mcp", { name: "tides", command: SERVER });
      expect(connected.ask).toMatchObject({ action: { kind: "server.connect", target: env.name, detail: SERVER } });
      expect(connected.result?.isError).toBe(false);
      const called = yield* asked("tides__where", {});
      expect(called.ask).toMatchObject({ action: { kind: "server.call", target: env.name }, about: "where of tides" });
      yield* level(id, "read");
      expect(yield* does("tides__where")).toMatchObject({ isError: true, isRefused: true });
      expect(yield* connect({})).toMatchObject({ isError: true, isRefused: true });
    }),
  );

  /** A credential in the zone of a thread, with that value. */
  const tokenFor = Effect.fnUntraced(function* (id: Thread.ThreadId, zoneId: ZoneId) {
    const ref = CredentialRef.make(`${OWN_STORE}/tides-${id.slice(0, 8)}`);
    yield* (yield* Credentials).create(
      { ref, description: "", zones: onlyIn(zoneId) },
      { _tag: "Secret", value: Redacted.make("low-water") },
    );
    return ref;
  });

  it.effect("asks once for all sides of a call, on a card that says each", () =>
    Effect.gen(function* () {
      const { id, zoneId, env, asked } = yield* workplace;
      const ref = yield* tokenFor(id, zoneId);
      yield* level(id, "ask");
      const connected = yield* asked("connect_mcp", { name: "tides", command: SERVER, credentials: { TOKEN: ref } });
      expect(connected.ask).toMatchObject({
        action: { kind: "server.connect", target: env.name, detail: SERVER },
        about: `It is called tides here and gets TOKEN from ${ref}.`,
        asked: {
          lines: expect.arrayContaining([
            { _tag: "Own", what: "commands" },
            { _tag: "Own", what: "credentials.use" },
          ]),
        },
      });
      expect(connected.result?.isError).toBe(false);
      const called = yield* asked("tides__where", {});
      expect(called.ask).toMatchObject({
        action: { kind: "server.call", target: env.name, detail: "" },
        about: `where of tides, which has ${ref}`,
        asked: {
          lines: expect.arrayContaining([
            { _tag: "Own", what: "commands" },
            { _tag: "Tools", category: "read" },
          ]),
        },
      });
      expect(called.result?.text).toContain('"TOKEN":"*********"');
    }),
  );

  it.effect("asks for a credential that it gives one, and goes by what is said of tools then too", () =>
    Effect.gen(function* () {
      const { id, zoneId, created, asked } = yield* workplace;
      const ref = yield* tokenFor(id, zoneId);
      yield* projectSays(created.projectId, ofTools("write", "ask"));
      const connected = yield* asked("connect_mcp", { name: "tides", command: SERVER, credentials: { TOKEN: ref } });
      expect(connected.ask).toMatchObject({ action: { kind: "credential.use", target: ref } });
      const quit = yield* asked("tides__quit", {});
      expect(quit.ask).toMatchObject({
        action: { kind: "tool.call", target: expect.stringMatching(/^thread\/tides@.+\/quit$/) },
      });
      expect(quit.result?.text).toContain("it ended with exit code 3");
      const log = yield* logOf(created);
      expect(log?.text).toContain("No more of ");
      expect(log?.text).not.toContain("low-water");
    }),
  );

  it.effect("asks before anything goes to an address outside, and reaches none in a private network", () =>
    Effect.gen(function* () {
      const { asked } = yield* workplace;
      const { ask, result } = yield* asked("connect_mcp", { name: "tides", url: "https://10.0.0.1/mcp" });
      expect(ask).toMatchObject({
        action: { kind: "server.reach", target: "10.0.0.1", detail: "https://10.0.0.1/mcp" },
      });
      expect(result).toMatchObject({ isError: true, text: expect.stringContaining("private network") });
    }),
  );

  it.effect(
    "adds one to the project only once the person agrees, also on Full, and then all of its threads have it",
    () =>
      Effect.gen(function* () {
        const { id, env, created, asked, does } = yield* workplace;
        yield* level(id, "full");
        const name = `tides-${id.slice(0, 8)}`;
        const wanted = { name, command: SERVER, for: "project" };
        const refused = yield* asked("connect_mcp", wanted, { _tag: "Declined" });
        expect(refused.ask).toMatchObject({ action: { kind: "server.add" }, asked: { steps: [] } });
        expect(refused.result?.isError).toBe(true);
        const added = yield* asked("connect_mcp", wanted);
        expect(added.result).toMatchObject({ isError: false, text: expect.stringContaining("with 3 tools") });
        expect(yield* (yield* McpRegistry).get(McpServerName.make(name))).toMatchObject({
          at: { _tag: "Command", environmentId: env.id, command: SERVER },
        });
        const other = yield* (yield* Threads).start("user", {
          place: { projectId: created.projectId },
          model: ModelId.make("demo/echo"),
          effort: null,
          message: { text: call(`${name.replaceAll("-", "_")}__where`, {}), attachmentIds: [] },
        });
        yield* (yield* AgentRunner).wake(other.id);
        expect(resultOf(yield* settled(other.id, 0))).toMatchObject({ isError: false });
        // It is the person's by now, and no agent takes its name.
        expect((yield* does("connect_mcp", { name, command: SERVER })).text).toContain("Give the server another name");
      }),
  );

  it.effect("has a subagent have one only if it says so", () =>
    Effect.gen(function* () {
      const { id, connect, does } = yield* workplace;
      yield* connect({ command: SERVER, variables: { TIDE: "high" } });
      const wrong = yield* does("delegate", { title: "Look", task: "Look at the tides", mcp_servers: ["wells"] });
      expect(wrong.text).toContain("You have connected only these: tides");
      const task = call("tides__where", {});
      yield* start(id, call("delegate", { title: "With", task, mcp_servers: ["tides"] }));
      yield* quiet(id, 1);
      yield* start(id, call("delegate", { title: "Without", task }));
      yield* quiet(id, 2);
      const history = yield* History;
      const results = yield* Effect.forEach(yield* childrenOf(id), (child) =>
        Effect.map(history.itemsAfter(child.id, 0), (items) => [child.title, resultOf(items)?.text] as const),
      );
      expect(Object.fromEntries(results)).toEqual({
        With: expect.stringContaining('"TIDE":"high"'),
        Without: expect.stringContaining("not available"),
      });
    }),
  );
});
