import type { Api } from "@earendil-works/pi-ai";
import type { EngineQuestion } from "@loft/engine/Engine";
import * as Schema from "effect/Schema";

const isRecord = Schema.is(Schema.Record(Schema.String, Schema.Unknown));
const within = (value: unknown, more: Readonly<Record<string, unknown>>) => ({
  ...(isRecord(value) ? value : {}),
  ...more,
});

/**
 * A request whose answer the provider holds to a JSON Schema, which Pi has no option for. Nothing for the older protocol
 * of OpenAI: servers that speak it do this in ways of their own, if at all, and some leave out what they do not know.
 */
export function structured(payload: unknown, api: Api, schema: NonNullable<EngineQuestion["schema"]>): unknown {
  if (!isRecord(payload)) {
    return undefined;
  }
  if (api === "anthropic-messages") {
    return {
      ...payload,
      output_config: within(payload["output_config"], { format: { type: "json_schema", schema } }),
    };
  }
  if (api === "openai-responses") {
    return {
      ...payload,
      text: within(payload["text"], { format: { type: "json_schema", name: "answer", strict: true, schema } }),
    };
  }
  return api === "google-generative-ai"
    ? {
        ...payload,
        config: within(payload["config"], { responseMimeType: "application/json", responseJsonSchema: schema }),
      }
    : undefined;
}
