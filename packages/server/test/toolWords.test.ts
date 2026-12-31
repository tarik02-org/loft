// @module-tag database
import type { ThreadId } from "@loft/domain/Thread";
import type { SayOfTools } from "@loft/domain/ToolWords";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { Requests } from "../src/access/Requests.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { McpRegistry } from "../src/mcp/McpRegistry.ts";
import { atAddress, McpServerName } from "@loft/domain/McpServer";
import { NO_ZONE } from "@loft/domain/Zones";
import { askedBy, quiet, say, start, thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { BOIL, kettlePlugin } from "./support/kits/kettle.ts";
import { resultOf } from "./support/plain.ts";
import { ofTools, projectSays } from "./support/policies.ts";

const said = Effect.fnUntraced(function* (...all: ReadonlyArray<SayOfTools["of"]>) {
  const catalog = yield* Catalog;
  yield* Effect.forEach(all, (of) => catalog.sayOfTools({ set: "kettle", of }));
});
const isBoiled = (id: ThreadId) => Effect.map(say(id, BOIL), (items) => resultOf(items)?.isError === false);
/** Who asks, which is declined. */
const asking = Effect.fnUntraced(function* (id: ThreadId) {
  yield* start(id, BOIL);
  const request = yield* Effect.fromNullishOr((yield* askedBy(id))[0]);
  yield* (yield* Requests).answer(request.id, { _tag: "Declined" });
  yield* quiet(id, 0);
  return request.ask._tag === "Approval" ? request.ask.asked?.by : undefined;
});

layer(LoftTest({ plugins: [kettlePlugin] }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("does as is said of a tool or of its category, until a policy says otherwise", () =>
    Effect.gen(function* () {
      const { id, projectId } = yield* thread();
      expect(yield* asking(id)).toMatchObject([{ kind: "basics" }]);

      yield* said({ _tag: "Category", category: "dangerous", word: "allow" });
      expect(yield* isBoiled(id)).toBe(true);

      yield* said({ _tag: "Tool", tool: "boil", word: "ask" });
      expect(yield* asking(id)).toEqual([{ kind: "set", name: "kettle" }]);

      yield* said({ _tag: "Tool", tool: "boil", word: null });
      yield* projectSays(projectId, ofTools("dangerous", "ask"));
      expect(yield* asking(id)).toMatchObject([{ kind: "policy" }]);

      yield* said({ _tag: "Tool", tool: "boil", word: "never" });
      yield* projectSays(projectId, ofTools("dangerous", "allow"));
      expect(yield* isBoiled(id)).toBe(false);
      yield* said({ _tag: "Tool", tool: "boil", word: null }, { _tag: "Category", category: "dangerous", word: null });
    }),
  );

  it.effect("takes a tool for what the person says that it is", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      yield* said({ _tag: "Tool", tool: "boil", category: "write" });
      expect(yield* isBoiled(id)).toBe(true);
      yield* said({ _tag: "Tool", tool: "boil", category: null });
      expect(yield* asking(id)).toMatchObject([{ kind: "basics" }]);
    }),
  );

  it.effect("forgets what was said of a server that is removed", () =>
    Effect.gen(function* () {
      const [registry, catalog] = [yield* McpRegistry, yield* Catalog];
      const name = McpServerName.make("harbour");
      yield* registry.create(
        {
          name,
          title: name,
          at: atAddress("https://harbour.example.com/mcp"),
          signIn: { _tag: "None" },
          zones: NO_ZONE,
        },
        { level: null },
      );
      yield* catalog.sayOfTools({ set: name, of: { _tag: "Category", category: "write", word: "ask" } });
      const ofHarbour = Effect.map(catalog.toolWords, (all) => all.filter(({ set }) => set === name));
      expect(yield* ofHarbour).toEqual([{ set: name, categories: { write: "ask" }, tools: {} }]);
      yield* registry.remove(name);
      expect(yield* ofHarbour).toEqual([]);
    }),
  );
});
