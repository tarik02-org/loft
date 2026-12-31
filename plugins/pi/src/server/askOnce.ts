import { createModels } from "@earendil-works/pi-ai/models";
import { MODEL_GONE } from "@loft/engine/Engine";
import type { Asked, EngineQuestion } from "@loft/engine/Engine";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { usedBy, rateFor } from "./events.ts";
import { Models } from "./models/Models.ts";
import type { OnAnswered } from "./models/piProvider.ts";
import { structured } from "./models/structured.ts";
import { readPiOptions } from "./options.ts";
import { fromPi } from "./pi.ts";
import { textIn } from "./summing.ts";

/** Of a provider that is away or overloaded, as its own library would have it. */
const RETRIES = 2;
/** What providers answer to a request that has something they do not know, or a schema that they do not take. */
const REFUSED = 400;

/** Asks a model once, without anything of a session. */
export const askOnce = Effect.fn("Pi.ask")(function* ({
  model: chosen,
  effort,
  speed,
  options: said,
  instructions,
  text,
  schema,
}: EngineQuestion) {
  const options = yield* readPiOptions(said);
  const { get } = yield* Models;
  let status: number | undefined;
  const onAnswered: OnAnswered = (response) => {
    status = response?.status;
  };
  const found = yield* get({ chosen, window: chosen.window ?? 0, options: { ...options, speed }, onAnswered });
  if (found === undefined) {
    return { text: "", used: {}, problem: MODEL_GONE } satisfies Asked;
  }
  const models = createModels();
  models.setProvider(found.provider);
  const timestamp = yield* Clock.currentTimeMillis;
  const asking = (held: EngineQuestion["schema"]) =>
    fromPi("ask", ({ abortSignal: signal }) =>
      models.completeSimple(
        found.model,
        { systemPrompt: instructions, messages: [{ role: "user", content: text, timestamp }] },
        {
          // Nobody asks the same again.
          cacheRetention: "none",
          maxRetries: options.retries ?? RETRIES,
          ...(effort === null || effort === "off" ? {} : { reasoning: effort }),
          ...(options.timeoutSeconds === undefined ? {} : { timeoutMs: options.timeoutSeconds * 1000 }),
          ...(signal === undefined ? {} : { signal }),
          ...(held === undefined ? {} : { onPayload: (payload) => structured(payload, found.model.api, held) }),
        },
      ),
    );
  const first = yield* asking(schema);
  // Nobody knows which models can be held to a schema, and which schemas each provider takes.
  const answer =
    schema !== undefined && first.stopReason === "error" && status === REFUSED ? yield* asking(undefined) : first;
  const { models: used } = usedBy(answer, () => rateFor(chosen.price, speed));
  const isAnswered = answer.stopReason !== "error" && answer.stopReason !== "aborted";
  return {
    text: textIn(answer.content),
    used,
    ...(isAnswered ? {} : { problem: answer.errorMessage ?? "it stopped" }),
  } satisfies Asked;
});
