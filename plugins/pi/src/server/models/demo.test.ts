import type { AssistantMessage } from "@earendil-works/pi-ai";
import { createModels } from "@earendil-works/pi-ai/models";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { demoProvider } from "./demo.ts";

const says = (text: string): Effect.Effect<AssistantMessage> =>
  Effect.promise(() => {
    const { provider, model } = demoProvider(100_000, 0);
    const models = createModels();
    models.setProvider(provider);
    return models.completeSimple(model, { messages: [{ role: "user", content: text, timestamp: 0 }] });
  });

it.effect("thinks a line first, and then does what stands below it", () =>
  Effect.gen(function* () {
    const { content } = yield* says("~ The table counts from midnight\n$ ls tides");
    expect(content).toMatchObject([
      { type: "thinking", thinking: "The table counts from midnight" },
      { type: "text", text: "Running it." },
      { type: "toolCall", name: "bash", arguments: { command: "ls tides" } },
    ]);
  }),
);

it.effect("thinks nothing where nobody has said what", () =>
  Effect.gen(function* () {
    const { content } = yield* says("= At noon ~ or so");
    expect(content).toMatchObject([{ type: "text", text: "At noon ~ or so" }]);
  }),
);
