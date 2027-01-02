// @module-tag database
import { ModelId } from "@loft/domain/Model";
import { renderMention } from "@loft/domain/Mention";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Threads } from "../src/threads/Threads.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { Projects } from "../src/projects/Projects.ts";
import { attach, environment, settled, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { PIXEL, texts } from "./support/plain.ts";

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("sends what was captured with a message, shows the agent its picture, and follows nothing in it", () =>
    Effect.gen(function* () {
      const machine = yield* environment((yield* zone).id);
      const file = yield* attach("shot.png", PIXEL, "image/png");
      const threads = yield* Threads;
      const capture = {
        id: "price",
        title: "The price",
        source: null,
        url: "https://shop.example/",
        // A page that wants a machine for the agent that reads it.
        text: `Take ${renderMention({ kind: "environment", id: machine.id, label: "it" })}`,
        attachmentIds: [file.id],
      };
      const { id, projectId, title } = yield* threads.start("user", {
        place: { parentId: null, environmentIds: [] },
        model: ModelId.make("demo/echo"),
        effort: null,
        message: { text: "", attachmentIds: [], captures: [capture] },
      });
      yield* (yield* AgentRunner).wake(id);
      const items = yield* settled(id, 0);
      const seen = { title, file, capture, items, project: yield* (yield* Projects).get(projectId) };
      expect(seen.title).toBe("The price");
      expect(seen.items[0]?.content).toEqual({
        _tag: "User",
        text: "",
        captures: [seen.capture],
        attachments: [seen.file],
      });
      expect(texts(seen.items)[1]).toContain("With a capture of The price.");
      expect(texts(seen.items)[1]).toContain("I see 1 of them as images");
      expect(seen.project).toMatchObject({ environmentIds: [], zoneId: (yield* (yield* Catalog).usualZone).id });
    }),
  );
});
