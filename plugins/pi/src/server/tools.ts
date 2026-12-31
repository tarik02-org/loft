import { CallId } from "@loft/domain/CallId";
import type { Context as PiContext } from "@earendil-works/chord/context";
import type { ImageContent, TextContent } from "@earendil-works/pi-ai";
import type { ToolExecutionApi, ToolRegistration } from "@earendil-works/pi-durable";
import { factsOf } from "@loft/domain/ToolFacts";
import { answerOf } from "@loft/engine/Tool";
import type { Answered, Image, Tool, Toolset } from "@loft/engine/Tool";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Base64 from "effect/encoding/Base64";

/** Runs an effect for Pi, which may stop it. */
type RunForPi = <A, E>(effect: Effect.Effect<A, E>, context: PiContext) => Promise<A>;

const text = (value: string) => ({ type: "text" as const, text: value });

export const imageContent = ({ mimeType, bytes }: Image): ImageContent => ({
  type: "image",
  mimeType,
  data: Base64.encode(bytes),
});

const decodeJson = Schema.decodeUnknownSync(Schema.MutableJson);

/** Pi keeps the details with the result, and shows them to no model. */
const resultOf = ({ output: answered, isError }: Answered) => {
  const { text: words, images = [] } = answered;
  // Some providers refuse an empty text, and a script gets an image that is alone as one.
  const output: Array<TextContent | ImageContent> = [
    ...(words === "" ? [] : [text(words)]),
    ...images.map(imageContent),
  ];
  return {
    output,
    details: decodeJson(factsOf(answered)),
    ...(isError ? { isError } : {}),
    ...(answered.endsTurn === true ? { control: { terminate: true } } : {}),
  };
};

/** In characters, of what a call prints, which Pi makes the result of one that is stopped. It writes all of it anew each time that there is more. */
const LONGEST_KEPT = 50_000;
/** Loft has cut what a call answers, and says so in it. Pi would take the end away, where it says how a command ended. */
const UNCUT = { maxBytes: Infinity, maxLines: Infinity };

/** The tool as Pi runs it. A failure becomes the agent's answer; a defect fails the call. */
export const toRegistration = (tool: Tool, run: RunForPi, resumes: () => boolean): ToolRegistration => ({
  name: tool.name,
  description: tool.description,
  parameters: tool.parameters,
  replay: tool.resumable ? "safe" : "unsafe",
  // One of a step that does more than look has all of them run one after another.
  executionMode: tool.readOnly ? "parallel" : "sequential",
  ...(tool.repair === undefined ? {} : { prepareArguments: tool.repair }),
  outputLimits: UNCUT,
  execute: (input: unknown, api: ToolExecutionApi, context: PiContext) => {
    let kept = 0;
    return run(
      answerOf(tool, input, {
        callId: CallId.make(api.callId),
        output: (chunk) => {
          if (kept < LONGEST_KEPT) {
            api.output(Excerpt.clip(chunk, LONGEST_KEPT - kept));
            kept += chunk.length;
          }
        },
        resumes,
      }).pipe(Effect.map(resultOf)),
      context,
    );
  },
});

/** Tools of a set as Pi runs them. Those that are deferred are found by a search first. */
export const registrationsOf = (
  { name, description, isDeferred, tools }: Toolset,
  run: RunForPi,
  resumes: () => boolean,
): ReadonlyArray<ToolRegistration> =>
  tools.map((tool) => ({
    ...toRegistration(tool, run, resumes),
    namespace: { name, description },
    ...(isDeferred ? { deferred: true as const } : {}),
  }));
