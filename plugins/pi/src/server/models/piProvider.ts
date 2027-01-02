import type {
  Api,
  AssistantMessageEvent,
  Model,
  ProviderResponse,
  SimpleStreamOptions,
  ThinkingLevelMap,
} from "@earendil-works/pi-ai";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { googleGenerativeAIApi } from "@earendil-works/pi-ai/api/google-generative-ai.lazy";
import { lazyStream } from "@earendil-works/pi-ai/api/lazy";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy";
import { createProvider } from "@earendil-works/pi-ai/models";
import type { Provider } from "@earendil-works/pi-ai/models";
import { Effort } from "@loft/domain/Model";
import type { Price, Speed } from "@loft/domain/Model";
import type { AgentProtocol } from "@loft/domain/Provider";
import type { ChosenModel } from "@loft/engine/Engine";
import { openedHeaders, openedKey } from "@loft/plugin/server/Models";
import type { ModelProvider, ProvidedModel } from "@loft/plugin/server/Models";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { PiOptions } from "../options.ts";
import { APIS, lookUp, protocolOf } from "./catalog.ts";

/** Anthropic's protocol has to be told how long an answer may be. Nobody is shown this as if it were known. */
const ASKED_LENGTH = 32_000;

/** What the provider calls a level. One that the model does not take is `null`. */
const levelsOf = (efforts: ReadonlyArray<Effort>, usual: ThinkingLevelMap | undefined): ThinkingLevelMap =>
  Object.fromEntries(
    Effort.literals.flatMap((level): ReadonlyArray<readonly [Effort, string | null]> => {
      if (!efforts.includes(level)) {
        return [[level, null]];
      }
      const said = usual?.[level];
      // Pi takes the two highest only where they have a name.
      return typeof said === "string" ? [[level, said]] : level === "xhigh" || level === "max" ? [[level, level]] : [];
    }),
  );

/** Pi counts each call by its own size, as Loft does. */
const costOf = (price: Price | null): Model<Api>["cost"] => {
  const { tiers, ...rates } = price ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, tiers: [] };
  return {
    ...rates,
    tiers: tiers.map(({ above, input, output, cacheRead, cacheWrite }) => ({
      inputTokensAbove: above,
      input,
      output,
      cacheRead,
      cacheWrite,
    })),
  };
};

/** What Pi knows of how a model wants to be spoken to, if it is spoken to there as Pi would. */
export const knownOf = ({
  id,
  protocol,
  baseUrl,
}: Pick<ProvidedModel, "id" | "protocol" | "baseUrl">): Model<Api> | undefined => {
  const { entry, isOfService = false } = lookUp(baseUrl, id) ?? {};
  // Servers that speak OpenAI's older protocol all do it in a way of their own.
  return entry !== undefined && protocolOf(entry) === protocol && (isOfService || protocol !== "openai-completions")
    ? entry
    : undefined;
};

/** A model as Loft knows it, with what only Pi knows of how it wants to be spoken to. */
export const piModel = (
  provider: string,
  { id, name, protocol, baseUrl, efforts, takes }: ProvidedModel & { readonly protocol: AgentProtocol },
  { longestAnswer, price }: ChosenModel,
  window: number,
): Model<Api> => {
  const { entry } = lookUp(baseUrl, id) ?? {};
  const isSpokenSo = entry !== undefined && protocolOf(entry) === protocol;
  return {
    ...knownOf({ id, protocol, baseUrl }),
    id,
    name,
    provider,
    api: APIS[protocol],
    baseUrl,
    reasoning: (efforts ?? []).some((level) => level !== "off"),
    thinkingLevelMap: levelsOf(efforts ?? ["off"], isSpokenSo ? entry.thinkingLevelMap : undefined),
    // Pictures are shown to one that nobody knows, as it may well see them.
    input: takes?.includes("image") === false ? ["text"] : ["text", "image"],
    contextWindow: window,
    maxTokens: longestAnswer ?? (protocol === "anthropic-messages" ? ASKED_LENGTH : 0),
    cost: costOf(price),
  };
};

export type Sampling = PiOptions & { readonly speed?: Speed | undefined };

export const supportsSpeed = (api: string, speed: Speed) =>
  api === "openai-responses" || (api === "openai-completions" && speed === "fast");

const isRecord = Schema.is(Schema.Record(Schema.String, Schema.Unknown));
/** Where each protocol has the longest answer. */
const LENGTHS: ReadonlySet<string> = new Set(["max_tokens", "max_completion_tokens", "max_output_tokens"]);

/** What is sent, with what Pi has no name for, and without what it makes up. */
const completed = (payload: unknown, api: Api, { topP, speed }: Sampling, isLengthKnown: boolean): unknown => {
  if (!isRecord(payload)) {
    return payload;
  }
  const isOmitted = (name: string) => !isLengthKnown && api !== "anthropic-messages" && LENGTHS.has(name);
  const sent = Object.fromEntries(Object.entries(payload).filter(([name]) => !isOmitted(name)));
  if (api === "google-generative-ai") {
    const { maxOutputTokens, ...config } = isRecord(payload["config"]) ? payload["config"] : {};
    return {
      ...sent,
      config: {
        ...config,
        ...(isLengthKnown ? { maxOutputTokens } : {}),
        ...(topP === undefined ? {} : { topP }),
      },
    };
  }
  if (speed !== undefined && speed !== "normal" && supportsSpeed(api, speed)) {
    sent["service_tier"] = speed === "fast" ? "priority" : speed;
  }
  const { thinking } = sent;
  // Anthropic refuses it from models that think.
  const thinks = isRecord(thinking) && thinking["type"] !== "disabled";
  return topP === undefined || thinks ? sent : { ...sent, top_p: topP };
};

/** Hears of each request, and then of how it was answered. */
export type OnAnswered = (response: ProviderResponse | undefined) => void;

const sampled = (
  { api }: Model<Api>,
  options: Sampling,
  isLengthKnown: boolean,
  onAnswered: OnAnswered,
  asking: SimpleStreamOptions = {},
): SimpleStreamOptions => ({
  ...asking,
  ...(options.temperature === undefined ? {} : { temperature: options.temperature }),
  onPayload: (payload, model) =>
    Effect.promise(() => {
      // Without an answer, the one before says nothing of this request.
      onAnswered(undefined);
      return Promise.resolve(asking.onPayload?.(payload, model));
    }).pipe(
      Effect.map((changed) => completed(changed ?? payload, api, options, isLengthKnown)),
      Effect.runPromise,
    ),
  onResponse: (response, model) => {
    onAnswered(response);
    return asking.onResponse?.(response, model);
  },
});

/** Pi itself cuts some refusals at 4000 characters, and says so behind them. */
const LONGEST_REFUSAL = 5000;
/** Some services say the whole request back with why they refuse it, and with it all pictures of the conversation. */
const shortenRefusal = (event: AssistantMessageEvent): void => {
  if (event.type === "error" && event.error.errorMessage !== undefined) {
    event.error.errorMessage = Excerpt.counted(event.error.errorMessage, LONGEST_REFUSAL);
  }
};

/** A provider with the one model that a session uses, and all that a person said of how to ask it. */
export function piProvider(
  offered: ModelProvider,
  model: Model<Api>,
  { longestAnswer }: Pick<ChosenModel, "longestAnswer">,
  options: Sampling,
  onAnswered: OnAnswered,
): Provider {
  const auth = {
    apiKey: openedKey(offered),
    headers: { ...openedHeaders(offered) },
  };
  const provider = createProvider({
    id: offered.name,
    auth: { apiKey: { name: "API key", resolve: () => Promise.resolve({ auth, source: "settings" }) } },
    models: [model],
    api: {
      "anthropic-messages": anthropicMessagesApi(),
      "openai-responses": openAIResponsesApi(),
      "openai-completions": openAICompletionsApi(),
      "google-generative-ai": googleGenerativeAIApi(),
    } satisfies Record<(typeof APIS)[keyof typeof APIS], unknown>,
  });
  return {
    ...provider,
    streamSimple: (asked, context, asking) =>
      lazyStream(
        asked,
        () =>
          Promise.resolve(
            provider.streamSimple(asked, context, sampled(asked, options, longestAnswer !== null, onAnswered, asking)),
          ),
        { onEvent: shortenRefusal },
        asking?.signal,
      ),
  };
}
