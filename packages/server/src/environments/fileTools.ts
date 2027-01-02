import { isImage } from "@loft/domain/Attachment";
import { tagged } from "@loft/domain/messageTags";
import type { ToolExecutionApi, ToolExecutionResult, ToolRegistration } from "@earendil-works/pi-durable";
import { createNodePiImages } from "@earendil-works/pi-durable/images/pi-images/node";
import {
  createEditTool,
  createReadTool,
  createWriteTool,
  DEFAULT_IMAGE_LIMITS,
} from "@earendil-works/pi-durable/tools";
import { inputOf, invalid, LONGEST_FOR_SCRIPT, STRICT, ToolFailure } from "@loft/engine/Tool";
import type { Image, Tool, ToolCall, ToolOutput } from "@loft/engine/Tool";
import * as ErrorText from "@loft/utils/ErrorText";
import * as FileSize from "@loft/utils/FileSize";
import * as PlainText from "@loft/utils/PlainText";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Base64 from "effect/encoding/Base64";

import type { FilesOfPlace } from "./EnvironmentFiles.ts";
import { onFiles } from "./onFiles.ts";
import { fromPi } from "./pi.ts";

type BeginOnce = (callId: ToolCall["callId"]) => Effect.Effect<void, ToolFailure>;

/** The files of the environment a call names. Asked at every call, so what is detached stops being reachable at once. */
type OpenFiles = (at: string | undefined) => Effect.Effect<FilesOfPlace, ToolFailure>;

const At = { at: Schema.optionalKey(Schema.String) };
const Read = Schema.Struct({
  ...At,
  path: Schema.String,
  offset: Schema.optionalKey(Schema.Finite),
  limit: Schema.optionalKey(Schema.Finite),
});
const Write = Schema.Struct({ ...At, path: Schema.String, content: Schema.String });
const Edit = Schema.Struct({
  ...At,
  path: Schema.String,
  edits: Schema.NonEmptyArray(Schema.Struct({ oldText: Schema.String, newText: Schema.String })),
});
const decodeRead = Schema.decodeUnknownEffect(inputOf("read", Read), STRICT);
const decodeWrite = Schema.decodeUnknownEffect(inputOf("write", Write), STRICT);
const decodeEdit = Schema.decodeUnknownEffect(inputOf("edit", Edit), STRICT);
type Input = typeof Read.Type | typeof Write.Type | typeof Edit.Type;

/** Makes images fit: without it `read` refuses those that are larger than models take, as photos and screenshots are. */
export const makeImages = Effect.fn("makeImages")(() => Effect.promise(() => createNodePiImages()));

export type Images = Effect.Success<ReturnType<typeof makeImages>>;

/** The image as it is, or made to fit if it is larger than models take. Nothing for one that cannot be made to. */
export const fitted = (images: Images, image: Image): Effect.Effect<ReadonlyArray<Image>> =>
  // The limit is of base64, which takes four characters for three bytes.
  (image.bytes.length * 4) / 3 <= DEFAULT_IMAGE_LIMITS.maxBytes
    ? Effect.succeed([image])
    : Effect.map(
        Effect.promise(() => images.prepare(image.bytes, image.mimeType, DEFAULT_IMAGE_LIMITS)),
        (prepared) => (prepared === undefined ? [] : imageOf(prepared)),
      );

/** What the tools ask of Pi's harness, which none is here. Images are fitted to a model by the engine that has it. */
const apiOf = (env: FilesOfPlace, { callId, output }: ToolCall) =>
  // SAFETY: Pi's file tools use nothing else of it.
  ({
    env,
    callId,
    output,
    agent: () => Promise.resolve({}),
    models: { getModel: () => undefined },
  }) as unknown as ToolExecutionApi;

const imageOf = ({ mimeType, data }: { readonly mimeType: string; readonly data: string }): ReadonlyArray<Image> => {
  const file = { mimeType };
  const bytes = Base64.decode(data);
  return isImage(file) && Result.isSuccess(bytes) ? [{ mimeType: file.mimeType, bytes: bytes.success }] : [];
};

/**
 * The answer as Pi's harness would give it to a model: the text, with the tool's remarks after it, which a person is not
 * shown. A script takes the text for the file.
 */
const outputOf = ({ output = [], diagnostics = [] }: ToolExecutionResult, inScript: boolean): ToolOutput => {
  const remarks = inScript ? [] : diagnostics.map(({ severity, message }) => `[${severity}] ${message}`);
  const text = output.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n\n");
  const images = output.flatMap((part) => (part.type === "image" ? imageOf(part) : []));
  return {
    text: [...(text === "" ? [] : [text]), ...(remarks.length === 0 ? [] : [tagged("harness", remarks)])].join("\n\n"),
    answer: { start: 0, end: text.length },
    ...(images.length === 0 ? {} : { images }),
  };
};

const PNG = [0x89, 0x50, 0x4e, 0x47];
/** How large a file is, and all of it if it may be a picture that moves: Pi takes that for text. */
const lookAt = Effect.fnUntraced(function* (env: FilesOfPlace, path: string) {
  const reader = yield* Effect.acquireRelease(
    onFiles((context) => env.openBinaryReader(path, undefined, context)),
    (opened) => Effect.ignore(fromPi("files", (context) => opened.close(context))),
  );
  const { size } = yield* onFiles((context) => reader.info(context));
  const head = yield* onFiles((context) => reader.read(0, PNG.length, context));
  const isPng = PNG.every((byte, at) => head[at] === byte);
  return { size, moving: isPng ? yield* onFiles((context) => reader.read(0, size, context)) : undefined };
}, Effect.scoped);

/** What was read, unless that is no text: then the first picture of one that moves, or a line that says so. */
const withoutGarble = Effect.fnUntraced(function* (
  images: Images,
  env: FilesOfPlace,
  { path }: typeof Read.Type,
  output: ToolOutput,
  inScript: boolean,
) {
  if (!PlainText.isGarbled(output.text)) {
    return output;
  }
  const seen = yield* Effect.option(lookAt(env, path));
  const { size, moving } = seen._tag === "Some" ? seen.value : {};
  // Called so, it is made into a picture that stands still.
  const still = moving && (yield* Effect.promise(() => images.prepare(moving, "image/apng", DEFAULT_IMAGE_LIMITS)));
  if (still !== undefined) {
    const remark = `[info] ${path} is an animated picture. This is the first of its pictures.`;
    return {
      text: inScript ? "" : tagged("harness", [remark]),
      answer: { start: 0, end: 0 },
      images: imageOf(still),
    };
  }
  const large = size === undefined ? "" : `: ${FileSize.say(size)}`;
  return yield* new ToolFailure({ message: `Not text${large}, and no picture that can be shown` });
});

/** Pi's words for its tools, said shorter: they are in every request. */
const WORDS = {
  read: {
    does: "Read a file: text, or an image (jpg, png, gif, webp, bmp). Text is cut at 2000 lines or 50 KB: go on with `offset`.",
    offset: "The line to begin at, from 1",
    limit: "How many lines at most",
  },
  write: { does: "Write a file, with the folders that it needs. One that is there is replaced." },
  edit: {
    does: "Replace exact texts in a file. Each `oldText` is looked for in the file as it was, and has to be there just once. They must not overlap: make one of changes to the same or neighboring lines, and leave out large parts that stay between others.",
  },
} as const satisfies Record<string, { readonly does: string } & Readonly<Record<string, string>>>;
type Properties = Readonly<Record<string, Schema.Json>>;
/** The arguments with these words alone, also those within others. */
const saidShorter = (properties: Properties, words: Readonly<Record<string, string>>): Properties =>
  Object.fromEntries(
    Object.entries(properties).map(([name, schema]) => {
      const { description: _description, ...rest } = isObject(schema) ? schema : {};
      const { items } = rest;
      const within = isObject(items) && isObject(items["properties"]) ? items["properties"] : undefined;
      return [
        name,
        {
          ...rest,
          ...(within === undefined || !isObject(items)
            ? {}
            : { items: { type: "object", properties: saidShorter(within, words), required: Object.keys(within) } }),
          ...(words[name] === undefined ? {} : { description: words[name] }),
        },
      ];
    }),
  );
const isObject = Schema.is(Schema.Record(Schema.String, Schema.Json));

/** One of Pi's tools as Loft's, with an `at` argument, run on the files of the environment it names. */
const located = (
  open: OpenFiles,
  tool: ToolRegistration,
  { does, ...words }: { readonly does: string } & Readonly<Record<string, string>>,
  decode: (input: unknown) => Effect.Effect<Input, Schema.SchemaError>,
  beforeChange: BeginOnce | undefined,
  /** The same for a script, where that takes more. */
  forScript: ToolRegistration,
  /** Looks at what came of it. */
  checked: (
    env: FilesOfPlace,
    given: Input,
    output: ToolOutput,
    inScript: boolean,
  ) => Effect.Effect<ToolOutput, ToolFailure> = (_env, _given, output) => Effect.succeed(output),
): Tool => {
  // SAFETY: Pi's file tools take an object schema, and a schema is JSON.
  const parameters = tool.parameters as { readonly properties: Properties; readonly required?: ReadonlyArray<string> };
  const repair = (input: unknown): unknown => tool.prepareArguments?.(input) ?? input;
  return {
    name: tool.name,
    description: does,
    parameters: {
      type: "object",
      properties: { at: { type: "string" }, ...saidShorter(parameters.properties, words) },
      required: parameters.required ?? [],
    },
    repair,
    resumable: true,
    readOnly: beforeChange === undefined,
    run: Effect.fnUntraced(function* (input, call) {
      const { at, ...given } = yield* Effect.catchTag(decode(repair(input)), "SchemaError", (error) =>
        Effect.fail(invalid(error)),
      );
      const env = yield* open(at);
      if (beforeChange !== undefined) {
        yield* beforeChange(call.callId);
      }
      const asked = call.inScript ? forScript : tool;
      const result = yield* fromPi(tool.name, (context) => asked.execute(given, apiOf(env, call), context)).pipe(
        Effect.catchTag("PiFailed", (failure) =>
          Effect.fail(new ToolFailure({ message: ErrorText.of(failure.cause) })),
        ),
      );
      if (result.kind !== undefined) {
        return yield* Effect.die(new Error("A file tool of Pi waits for something"));
      }
      // A script would take it for the whole file.
      const cut = call.inScript ? result.diagnostics?.find(({ code }) => code === "truncated") : undefined;
      if (cut !== undefined) {
        return yield* new ToolFailure({
          message: `It is more than a script can take at once: read it in parts, with \`offset\` and \`limit\`. ${cut.message}`,
        });
      }
      const output = outputOf(result, call.inScript);
      return result.isError === true
        ? yield* new ToolFailure({ message: output.text })
        : yield* checked(env, given, output, call.inScript);
    }),
  };
};

/** Pi's own `read`, `write` and `edit`, for any engine. */
export const fileTools = (open: OpenFiles, images: Images, beginOnce: BeginOnce): ReadonlyArray<Tool> => {
  const [read, write, edit] = [createReadTool({ images }), createWriteTool(), createEditTool()];
  // Half of what a script can take, as signs take more in JSON.
  const readForScript = createReadTool({
    images,
    maxLines: Number.MAX_SAFE_INTEGER,
    maxBytes: LONGEST_FOR_SCRIPT / 2,
  });
  return [
    located(open, read, WORDS.read, decodeRead, undefined, readForScript, (env, given, output, inScript) =>
      withoutGarble(images, env, given, output, inScript),
    ),
    located(open, write, WORDS.write, decodeWrite, beginOnce, write),
    located(open, edit, WORDS.edit, decodeEdit, beginOnce, edit),
  ];
};
