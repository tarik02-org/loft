// @module-tag database
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { WorkspaceFiles } from "../src/files/WorkspaceFiles.ts";
import { Threads } from "../src/threads/Threads.ts";
import { say, settled, start, thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { asked } from "./support/kits/memoryKit.ts";
import { codeOf, pluginFile } from "./support/kits/pluginFiles.ts";
import { everywhereSays, ofTool } from "./support/policies.ts";

const adding = (version: string) => call("add_plugin", { path: `tides-${version}.loft`, what: "The next high water" });

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })("a plugin that an agent has made", (it) => {
  it.effect("runs once the person agrees, and then without a question where a line allows it", () =>
    Effect.gen(function* () {
      const files = yield* WorkspaceFiles;
      const threads = yield* Threads;
      const { id, projectId } = yield* thread();
      const make = Effect.fnUntraced(function* (version: string, code?: string) {
        const file = yield* pluginFile({ version, ...(code === undefined ? {} : { code }) });
        yield* files.write(projectId, `/workspace/tides-${version}.loft`, file);
      });
      const toldOf = (version: string) => Effect.map(say(id, adding(version)), (items) => resultOf(items));

      yield* make("1.0.0");
      const position = (yield* threads.itemsAfter(id, 0)).at(-1)?.position ?? 0;
      yield* start(id, adding("1.0.0"));
      const request = yield* asked({ id });
      expect(request.ask).toMatchObject({
        _tag: "Install",
        of: { _tag: "Plugin", name: "Tides", version: "1.0.0", before: null, signer: null },
        what: "The next high water",
      });
      yield* (yield* Requests).answer(request.id, { _tag: "Approved" });
      expect(resultOf(yield* settled(id, position))).toMatchObject({
        isError: false,
        text: expect.stringContaining("Tides 1.0.0 runs"),
      });

      yield* everywhereSays(ofTool("loft/add_plugin", "allow"));
      yield* make("1.1.0");
      expect((yield* toldOf("1.1.0"))?.text).toContain("Tides 1.1.0 runs");
      yield* make("1.2.0", codeOf('Layer.effectDiscard(Effect.die(new Error("no water")))'));
      expect(yield* toldOf("1.2.0")).toMatchObject({
        isError: true,
        text: expect.stringContaining("Tides 1.2.0 did not start, so 1.1.0 runs again: no water"),
      });
    }),
  );
});
