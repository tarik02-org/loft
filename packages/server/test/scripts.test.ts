// @module-tag database
import * as Layer from "effect/Layer";
import { ModelId } from "@loft/domain/Model";
import { EngineId } from "@loft/domain/Engine";
import type * as Environment from "@loft/domain/Environment";
import type * as Thread from "@loft/domain/Thread";
import { namedIn, NO_ZONE } from "@loft/domain/Zones";
import { modern } from "@loft/mcp/testing/servers";
import { makeWorkshop, makeWorkshopServer } from "@loft/mcp/testing/workshop";
import { claudePlugin } from "@loft/plugin-claude/server/plugin";
import { hasProgram } from "@loft/plugin-claude/testing/hasProgram";
import { makeStandIn } from "@loft/plugin-claude/testing/standIn";
import * as Effect from "effect/Effect";
import { describe, expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { installedPlugins } from "./support/installed.ts";
import { Terminals } from "../src/terminals/Terminals.ts";
import { Threads } from "../src/threads/Threads.ts";
import { added, startOutside, zoned } from "./support/kits/mcpServer.ts";
import { environment, quiet, say, settled, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer } from "./support/loft/loftTest.ts";
import { forFile } from "./support/forFile.ts";
import { call, make, resultOf, untilMade } from "./support/plain.ts";
import { turnOnClaude, CLAUDE } from "./support/kits/claude.ts";
import { EVERYTHING } from "./support/policies.ts";
import { childrenOf } from "./support/threads.ts";

/** In place of Anthropic. */
const api = await forFile(makeStandIn());
const options = {
  plugins: [...installedPlugins.filter(({ id }) => id !== "pi"), claudePlugin],
};

const script = (code: string) => call("codemode", { code });
const callsOf = (item: Thread.ItemContent | undefined) =>
  item?._tag === "ToolResult" ? (item.calls ?? []).map(({ name, state }) => `${name} ${state}`) : [];

const PI = { engine: EngineId.make("pi"), model: ModelId.make("demo/echo") };

layer(LoftThatStops(options).pipe(Layer.tap((loft) => Effect.provideContext(onServer(turnOnClaude(api.url)), loft))), {
  excludeTestServices: true,
  timeout: "1 minute",
})((it) => {
  // What a script does by itself, over a cut, an outage or another server, is in `scriptsKept.test.ts`. Here are engines,
  // with the commands, the files and the subagents of a thread.
  const onEngine = (on: typeof PI) => {
    /** An idle thread of the engine. */
    const talk = Effect.fnUntraced(function* (environments: ReadonlyArray<Environment.Environment>) {
      const zoneId = namedIn(environments[0]?.zones ?? NO_ZONE)[0];
      const created = yield* (yield* Threads).start("user", {
        place: {
          parentId: null,
          environmentIds: environments.map(({ id }) => id),
          ...(zoneId === undefined ? {} : { zoneId }),
        },
        ...on,
        effort: null,
        message: { text: "test", attachmentIds: [] },
      });
      yield* (yield* AgentRunner).wake(created.id);
      yield* settled(created.id, 0);
      return created;
    });

    it.effect("runs a script that calls the tools, and answers with what it returns", () =>
      onServer(
        Effect.gen(function* () {
          const env = yield* environment((yield* zone).id);
          const created = yield* talk([env]);
          const code = `
        const outputs = await Promise.all([1, 2, 3].map((n) => tools.bash({ command: "echo " + n * n })));
        const failed = await tools.bash({ command: "echo why; exit 3" });
        const silent = await tools.bash({ at: "workspace", command: "grep plum /dev/null" });
        return { sum: outputs.map(({ output }) => Number(output)).reduce((a, b) => a + b), failed, silent };
      `;
          const result = resultOf(yield* say(created.id, script(code)));
          const terminals = (yield* (yield* Terminals).commands(created)).map(({ callId }) => callId);
          expect(result).toMatchObject({ isError: false });
          expect(JSON.parse(/\{.*\}/s.exec(result?.text ?? "")?.[0] ?? "")).toEqual({
            sum: 14,
            failed: { output: "why\n", exitCode: 3 },
            silent: { output: "", exitCode: 1 },
          });
          expect(callsOf(result)).toEqual(["bash done", "bash done", "bash done", "bash failed", "bash failed"]);
          // A person reads what an agent would that calls it itself.
          const errors = result?._tag === "ToolResult" ? result.calls?.map(({ error }) => error) : [];
          expect(errors).toEqual([null, null, null, "why\n\nExit code 3", "Exit code 1"]);
          // Each command has the terminal its call names, so a person can open it.
          const named = result?._tag === "ToolResult" ? result.calls?.slice(0, 4).map(({ callId }) => callId) : [];
          expect(new Set(terminals)).toEqual(new Set(named));
        }),
      ),
    );

    it.effect("has as many subagents in a turn at once as it may, and the others wait, when a script starts many", () =>
      onServer(
        Effect.gen(function* () {
          const env = yield* environment((yield* zone).id);
          const { id } = yield* talk([env]);
          const code = `
        const all = await Promise.allSettled([...Array(8).keys()].map((n) =>
          tools.delegate({ title: "helper " + n, task: ${JSON.stringify(`$ ${untilMade(`${env.cwd}/go`)}`)} })));
        return all.filter(({ status }) => status === "rejected").length;
      `;
          const result = resultOf(yield* say(id, script(code)));
          const children = yield* childrenOf(id);
          const waiting = children.filter(({ slot }) => slot?.state === "waits").length;
          yield* make(`${env.cwd}/go`);
          yield* quiet(id, 8);
          expect([children.length, waiting]).toEqual([8, 3]);
          expect(result?.text).toContain("0");
        }),
      ),
    );
  };
  describe("on pi", () => {
    onEngine(PI);
  });
  describe.skipIf(!hasProgram)("on claude", { tags: ["slow"] }, () => {
    onEngine(CLAUDE);
  });

  it.effect.skipIf(!hasProgram)(
    "keeps the tools of a large server out of the requests of an engine without a search",
    () =>
      onServer(
        Effect.gen(function* () {
          const workshop = makeWorkshop();
          workshop.tools.push(
            ...Array.from({ length: 400 }, (_, index) => ({
              name: `device_${index}`,
              description: index === 250 ? "Opens the garage door." : `Reads sensor number ${index} of the house.`,
              inputSchema: {
                type: "object",
                properties: { reason: { type: "string", description: "Why it is needed" } },
              },
            })),
          );
          const { url } = yield* startOutside(() => modern(() => makeWorkshopServer(workshop)).serve);
          const { zoneId, project } = yield* zoned(...EVERYTHING);
          const { name } = yield* added(url, [zoneId]);
          const { id } = yield* (yield* Threads).start("user", {
            place: { projectId: project.id, environmentIds: [] },
            ...CLAUDE,
            effort: null,
            title: "made here",
            message: { text: "test", attachmentIds: [] },
          });
          yield* (yield* AgentRunner).wake(id);
          yield* settled(id, 0);
          const code = `
        const found = await api({ query: "garage door", namespace: "${name}" });
        const tool = /device_\\d+/.exec(found)[0];
        return await tools["${name}__" + tool]({});
      `;
          const result = resultOf(yield* say(id, script(code)));
          const listed = JSON.stringify(api.requests.at(-1)?.body["tools"]);
          expect(result).toMatchObject({ isError: false, text: "called device_250" });
          expect(listed).toContain("codemode");
          expect(listed).not.toContain("device_");
        }),
      ),
  );
});
