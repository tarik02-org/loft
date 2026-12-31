import type { CallId } from "@loft/domain/CallId";
import type { ImageType } from "@loft/domain/Attachment";
import { untrustedIn } from "@loft/domain/Environment";
import { hideEvident } from "@loft/domain/evidentSecret";
import type { OwnTool, ReadArguments } from "@loft/domain/OwnTool";
import type { SecretHandle } from "@loft/domain/SecretHandle";
import { factsOf, ToolFacts } from "@loft/domain/ToolFacts";
import * as JsonText from "@loft/utils/JsonText";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";
import * as SchemaIssue from "effect/SchemaIssue";

/** Something the agent can do about it, such as a wrong argument. It reads the message. */
export class ToolFailure extends Schema.TaggedError<ToolFailure>()("ToolFailure", {
  message: Schema.String,
  ...ToolFacts.fields,
}) {}

/** With a text of ours. */
export const failed = (message: string): ToolFailure => new ToolFailure({ message });
/** The same where it was not let do what it is for, so that nothing was done. */
export const refused = (message: string): ToolFailure => new ToolFailure({ message, isRefused: true });
/** Of what went wrong, whose message is meant for the agent too. */
export const toFailure = (error: { readonly message: string }): ToolFailure => {
  const untrusted = untrustedIn(error);
  return new ToolFailure({ message: error.message, ...(untrusted === undefined ? {} : { untrusted }) });
};

/** What an agent is told of a call that ended with the server. */
export const CUT_OFF =
  "The server stopped while this ran, and nobody knows how far it got. It was not run again: look at how things are before you do.";
/** Nobody reads it: whoever took the thread over goes on with the call, and nothing that is said here is kept. */
export const TAKEN_OVER = "Another server runs this thread now.";

/** What an agent is told of a call whose tool has a fault. What that was is logged where the tool runs. */
export const BROKE = "The tool broke.";

/** One call of a tool. */
export interface ToolCall {
  /** The same when the call runs again after a restart. */
  readonly callId: CallId;
  /** Whether a script made it, which takes what the call answers as a value and shows the agent only what it returns. */
  readonly inScript: boolean;
  /** The mention to open from the call, as soon as the tool knows which one it is. */
  readonly linkTo?: (target: NonNullable<ToolFacts["callLink"]>) => void;
  /** Shows output while the call runs. Loft hears of it itself, so an engine need not. */
  readonly output: (text: string, unfinished?: () => string) => void;
  /** Why the call is interrupted: a stopped one is over, one the server's end cut off runs again later. */
  readonly resumes: () => boolean;
}

/** The same as a call's `resumes`, for services deep under it that are not handed the call. */
export const CallResumes = Context.Reference<ToolCall["resumes"]>("@loft/engine/Tool/CallResumes", {
  defaultValue: () => () => false,
});

/**
 * Around what a call waits for that may take any time, and does nothing meanwhile: a person's answer, or a machine that
 * wakes. An agent that gets a message then goes on without the call.
 */
export const CallWaits = Context.Reference<<A, E, R>(waiting: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>>(
  "@loft/engine/Tool/CallWaits",
  { defaultValue: () => (waiting) => waiting },
);

/** A question at a terminal that somebody has to answer before the command goes on. */
export interface Question {
  /** The address that Git wants a login for, if it is that. */
  readonly loginAt?: string;
  /** What the agent does in place of an answer, in a sentence. */
  readonly instead?: string;
}

/** A command that has printed nothing for long, or that stands at a question. */
export interface Silence {
  /** That of the call itself, also of one that a script made. */
  readonly callId: CallId;
  readonly command: string;
  /** When it printed last, or began, in milliseconds since the epoch. */
  readonly since: number;
  /** The end of what it had printed until then. */
  readonly printed: string;
  /** Whether a person is to type into it. */
  readonly isInteractive: boolean;
  /** Set where it was seen to ask something, which is the end of what it printed. */
  readonly question?: Question;
}

/**
 * Around the time in which a command prints nothing, once that is long or it asks something: it may wait for what nobody gives. Its agent goes
 * on without it, and is told so. Nothing of the command is stopped.
 */
export const CallSilences = Context.Reference<
  (silence: Silence) => <A, E, R>(quiet: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
>("@loft/engine/Tool/CallSilences", { defaultValue: () => () => (quiet) => quiet });

/**
 * Says of a call that nobody could go on with it from now on, so that a server which stops waits for its end. It comes
 * before anything is done or written down: once the server waits for nothing more it does not answer, and the call begins
 * with the next one. What it answers takes that back, for one that only waits again. A call of a tool that is not
 * `resumable` is so from the start.
 */
export const CallNeedsEnd = Context.Reference<Effect.Effect<() => void>>("@loft/engine/Tool/CallNeedsEnd", {
  defaultValue: () => Effect.succeed(() => {}),
});

/** For what a person or somebody else may just have answered as the call that waits for it is interrupted for good. */
export const CallStop = Context.Reference<{
  /** Whether its own agent stops it. */
  readonly isByAgent: () => boolean;
  /** What it came to all the same. That counts then, and its agent is told. */
  readonly cameTo: (output: ToolOutput) => void;
}>("@loft/engine/Tool/CallStop", { defaultValue: () => ({ isByAgent: () => false, cameTo: () => {} }) });

/** A secret unwrapped from an opaque `loft:secret/<id>` handle, together with what kind of secret it is. */
export interface ResolvedSecret {
  readonly value: Redacted.Redacted;
  readonly what: string;
}

/**
 * Opaque secret handle boundary for tool calls. Inside a `codemode` script, secrets are sealed on the server and
 * returned only as `loft:secret/<id>` handles so raw bytes never enter QuickJS, `ScriptJournal`, or the transcript.
 * Outside a script, `redact` masks with `***` and no handles are stored or resolved.
 */
export interface SecretVault {
  readonly store: (secret: Redacted.Redacted, what?: string) => Effect.Effect<SecretHandle | undefined>;
  readonly redact: (text: string) => Effect.Effect<string>;
  /** Returns what kind of secret `handle` refers to without decrypting it, or `undefined` if unknown/expired. */
  readonly describe: (handle: SecretHandle) => Effect.Effect<string | undefined>;
  readonly resolve: (handle: SecretHandle) => Effect.Effect<ResolvedSecret | undefined>;
}

const OUTSIDE_SCRIPT_SECRETS: SecretVault = {
  store: () => Effect.undefined,
  redact: (text) => Effect.succeed(hideEvident(text)),
  describe: () => Effect.undefined,
  resolve: () => Effect.undefined,
};

export const CallSecrets = Context.Reference<SecretVault>("@loft/engine/Tool/CallSecrets", {
  defaultValue: () => OUTSIDE_SCRIPT_SECRETS,
});

export interface Image {
  readonly mimeType: ImageType;
  readonly bytes: Uint8Array;
  /** Set where the text says how to see it again, so that nothing is missed by who gets only that. */
  readonly isInText?: true;
}

/** What a call answers with, when it is not only text. */
export interface ToolOutput extends ToolFacts {
  readonly text: string;
  /** What a script gets in place of the text, from a tool that says in `answers` what that is. No engine reads it. */
  readonly value?: Schema.Json;
  /** Shown to the agent, though not to a script. Those of a tool that only scripts can call come with the script's answer. */
  readonly images?: ReadonlyArray<Image>;
  /** That nothing has come of it. An agent that went on without the call hears so with its next message, and is not woken. */
  readonly isQuiet?: true;
  /**
   * The agent is done with this: if all calls of its step say so, the turn ends with what they answer, and the model is
   * not asked once more. If only some do, that is up to the engine.
   */
  readonly endsTurn?: true;
}

/** What a call came to, whichever way its tool says it. */
export const outputOf = (said: string | ToolOutput | ToolFailure): ToolOutput =>
  typeof said === "string" ? { text: said } : "message" in said ? { text: said.message, ...factsOf(said) } : said;

/** A call that is over, as an engine tells its model. */
export interface Answered {
  readonly output: ToolOutput;
  readonly isError: boolean;
}

/** The most characters of what a call answers. Loft keeps to it, so an engine that has a limit must allow as much. */
export const LONGEST_OUTPUT = 100_000;

/** The most of what a call gives a script, as JSON: only what the script returns is shown. */
export const LONGEST_FOR_SCRIPT = 1_000_000;

/** A tool of the agent, written in Effect. An engine stops a call by interrupting it. */
export interface Tool<R = never> {
  readonly name: string;
  readonly description: string;
  /** JSON Schema of the arguments, for the model. `run` checks them itself, so an engine need not. */
  readonly parameters: Schema.JsonObject;
  /** JSON Schema of the value that a script gets. Without it, a script gets the text. Models are told only by `api()`. */
  readonly answers?: Schema.JsonObject;
  /**
   * Set where few threads need it: what for, in a few words such as `work for later`. No request has its schema then, and
   * an agent is told only its name and this.
   */
  readonly rareFor?: string;
  /** Makes sense of what models often get wrong about the arguments, for an engine that does check them. */
  readonly repair?: (input: unknown) => unknown;
  /** Whether a call cut off by a restart may run again; the agent is told it was interrupted otherwise. */
  readonly resumable: boolean;
  /** Whether it only looks: such calls of a step run beside each other, and all others one after another. */
  readonly readOnly: boolean;
  /**
   * Whether a call may take long while it works, so that an agent that gets a message goes on without it, and is sent
   * later what it comes to: `docs/internals/harnesses.md`. Others are waited for, unless they only wait themselves
   * (`CallWaits`).
   */
  readonly leavable?: boolean;
  /** Whether an agent goes on without a call with these arguments from the start. Only of one that is `leavable`. */
  readonly inBackground?: (input: unknown) => boolean;
  readonly run: (input: unknown, call: ToolCall) => Effect.Effect<string | ToolOutput, ToolFailure, R>;
}

/** Runs a tool for the agent itself, and not for a script. `output` is for an engine that keeps what a call prints. */
export const answerOf = <R>(
  tool: Tool<R>,
  input: unknown,
  { callId, resumes, output = () => {} }: Pick<ToolCall, "callId" | "resumes"> & Partial<Pick<ToolCall, "output">>,
): Effect.Effect<Answered, never, R> =>
  tool.run(input, { callId, inScript: false, output, resumes }).pipe(
    Effect.map((said) => ({ output: outputOf(said), isError: false })),
    Effect.catchTag("ToolFailure", (failure) => Effect.succeed({ output: outputOf(failure), isError: true })),
  );

/** Tools that come and go while a session is open, such as those of an MCP server. */
export interface Toolset<R = never> {
  /** Names of tools of servers and plugins begin with it and `__`. Several may have the same name. */
  readonly name: string;
  readonly description: string;
  /** Whether an agent has to find them first: by a search, or from a script. Their schemas take no room until then. */
  readonly isDeferred: boolean;
  readonly tools: ReadonlyArray<Tool<R>>;
}

/** A set as agents get it: those of its tools that few threads need wait to be found. */
export const withRareApart = <R>({ tools, ...set }: Omit<Toolset<R>, "isDeferred">): ReadonlyArray<Toolset<R>> =>
  [
    { ...set, isDeferred: false, tools: tools.filter(({ rareFor }) => rareFor === undefined) },
    { ...set, isDeferred: true, tools: tools.filter(({ rareFor }) => rareFor !== undefined) },
  ].filter((one) => one.tools.length > 0);

/** Of numbers that may be any whole one. */
const isAny = (limit: Schema.Json | undefined) =>
  typeof limit === "number" && Math.abs(limit) === Number.MAX_SAFE_INTEGER;
/** Without what tells a model nothing: each request has it again. The call checks its arguments itself. */
const plain = (schema: Schema.Json): Schema.Json => {
  if (Array.isArray(schema)) {
    return schema.map(plain);
  }
  if (typeof schema !== "object" || schema === null) {
    return schema;
  }
  return Object.fromEntries(
    Object.entries(schema).flatMap(([key, value]): ReadonlyArray<readonly [string, Schema.Json]> => {
      if (key === "properties" && typeof value === "object" && value !== null) {
        // These are names, whatever they are.
        return [[key, Object.fromEntries(Object.entries(value).map(([name, one]) => [name, plain(one)]))]];
      }
      const isIdle =
        (key === "additionalProperties" && value === true) ||
        (key === "minLength" && value === 1) ||
        ((key === "minimum" || key === "maximum") && isAny(value));
      return isIdle ? [] : [[key, plain(value)]];
    }),
  );
};

/** An empty struct is described as anything but `null`, for which some providers refuse the whole request. */
const NO_ARGUMENTS = { type: "object", properties: {} };

/** What a tool with an `output` answers. An agent reads the value as JSON where there is no text for it. */
export interface Valued<Output> extends Omit<ToolOutput, "text" | "value"> {
  readonly value: Output;
  readonly text?: string;
}
export type Answer<Output> = [Output] extends [never] ? string | ToolOutput : Valued<Output>;

interface Making<Input, Encoded, Output, R> {
  readonly name: string;
  readonly description: string;
  readonly input: Schema.Codec<Input, Encoded>;
  /** What it answers, for scripts: they get a value of this, and not a text. */
  readonly output?: Schema.Codec<Output, Schema.Json>;
  readonly rareFor?: string;
  readonly resumable?: boolean;
  readonly readOnly?: boolean;
  readonly leavable?: boolean;
  readonly inBackground?: (input: unknown) => boolean;
  readonly run: (input: Input, call: ToolCall) => Effect.Effect<Answer<NoInfer<Output>>, ToolFailure, R>;
}

/** An argument that nothing reads is a mistake of the agent, which would take what comes of the call for something else. */
export const STRICT = { onExcessProperty: "error" } as const;
const formatted = SchemaIssue.makeFormatterStandardSchemaV1({
  leafHook: (issue) =>
    issue._tag === "UnexpectedKey" && SchemaAST.isObjects(issue.ast)
      ? `Unknown argument. There are: ${issue.ast.propertySignatures.map(({ name }) => String(name)).join(", ") || "none"}`
      : SchemaIssue.defaultLeafHook(issue),
});
/** What is wrong with the arguments, for the agent. */
export const invalid = ({ issue }: Schema.SchemaError): ToolFailure => {
  const said = formatted(issue).issues.map(({ message, path = [] }) =>
    path.length === 0 ? message : `${message}\n  at ${path.map((key) => `[${JsonText.of(key)}]`).join("")}`,
  );
  return failed(`Invalid arguments: ${said.join("\n")}`);
};

/** Checks what an agent gave, and tells it what is wrong with that. */
const checking = <Input, Encoded>(input: Schema.Codec<Input, Encoded>) => {
  const decode = Schema.decodeUnknownEffect(input, STRICT);
  return <Args extends ReadonlyArray<unknown>, A, R>(
    run: (input: Input, ...args: Args) => Effect.Effect<A, ToolFailure, R>,
  ) =>
    (given: unknown, ...args: Args): Effect.Effect<A, ToolFailure, R> =>
      decode(given).pipe(
        Effect.catchTag("SchemaError", (error) => Effect.fail(invalid(error))),
        Effect.flatMap((decoded) => run(decoded, ...args)),
      );
};
export const taking = <Input, Encoded, Args extends ReadonlyArray<unknown>, A, R>(
  input: Schema.Codec<Input, Encoded>,
  run: (input: Input, ...args: Args) => Effect.Effect<A, ToolFailure, R>,
): ((given: unknown, ...args: Args) => Effect.Effect<A, ToolFailure, R>) => checking(input)(run);

type Described<Input, Encoded, Output> = Omit<Making<Input, Encoded, Output, never>, "run">;
type Run<Input, Output, R> = Making<Input, unknown, Output, R>["run"];

/** With what a schema refers to in it. */
const jsonSchemaOf = (of: Schema.Top): Schema.JsonObject => {
  const { schema, definitions } = Schema.toJsonSchemaDocument(of);
  // SAFETY: a JSON Schema is JSON, though Effect does not say it of those that it makes.
  return (Object.keys(definitions).length === 0 ? schema : { ...schema, $defs: definitions }) as Schema.JsonObject;
};

/** Makes of an answer what scripts and agents get of it, by the schema that `api()` shows. */
const telling = <Output>(output: Schema.Codec<Output, Schema.Json>) => {
  const encode = Schema.encodeEffect(output);
  return ({ value: answered, text, ...more }: Valued<Output>): Effect.Effect<ToolOutput> =>
    Effect.map(Effect.orDie(encode(answered)), (value) => ({ ...more, text: text ?? JsonText.of(value), value }));
};

/** A tool that each caller has with a `run` of its own, while all else of it, such as its schema, is made once. */
export const describe = <Input, Encoded, Output = never>({
  input,
  output,
  resumable = false,
  readOnly = false,
  leavable = false,
  ...described
}: Described<Input, Encoded, Output>): (<R>(run: Run<Input, Output, R>) => Tool<R>) => {
  const parameters = plain(jsonSchemaOf(input)) as Schema.JsonObject;
  const answers = output === undefined ? undefined : jsonSchemaOf(output);
  const told = output === undefined ? undefined : telling(output);
  const checked = checking(input);
  return (run) => ({
    ...described,
    parameters: "type" in parameters ? parameters : NO_ARGUMENTS,
    resumable,
    readOnly,
    leavable,
    ...(answers === undefined ? {} : { answers }),
    run: checked((given, call) =>
      told === undefined
        ? // SAFETY: without an `output`, a run answers with a text.
          (run(given, call) as Effect.Effect<string | ToolOutput, ToolFailure, Effect.Services<ReturnType<typeof run>>>)
        : // SAFETY: and with one, always with a value of it.
          Effect.flatMap(run(given, call), (said) => told(said as Valued<Output>)),
    ),
  });
};
export const make = <Input, Encoded, R, Output = never>({
  run,
  ...described
}: Making<Input, Encoded, Output, R>): Tool<R> => describe(described)(run);

type ReadOf<Name extends OwnTool> = Name extends keyof ReadArguments ? ReadArguments[Name] : unknown;
/** A schema that has all arguments which others read. One that is optional could be missing without a word otherwise. */
type Said<Name extends OwnTool, Input, Encoded> = Schema.Codec<Input, Encoded> &
  ([Exclude<keyof ReadOf<Name>, keyof Encoded>] extends [never]
    ? unknown
    : { readonly missing: Exclude<keyof ReadOf<Name>, keyof Encoded> });

/** The arguments of one of Loft's own tools, which others read as `@loft/domain/OwnTool` has them. */
export const inputOf = <Name extends OwnTool, Input, Encoded extends ReadOf<Name>>(
  _name: Name,
  input: Said<Name, Input, Encoded>,
): Schema.Codec<Input, Encoded> => input;

type OwnDescribed<Name extends OwnTool, Input, Encoded, Output> = Omit<
  Described<Input, Encoded, Output>,
  "name" | "input"
> & {
  readonly name: Name;
  readonly input: Said<Name, Input, Encoded>;
};
/** The same of one of Loft's own tools. */
export const describeOwn = <Name extends OwnTool, Input, Encoded extends ReadOf<Name>, Output = never>(
  options: OwnDescribed<Name, Input, Encoded, Output>,
) => describe<Input, Encoded, Output>(options);
/** One of Loft's own tools. */
export const own = <Name extends OwnTool, Input, Encoded extends ReadOf<Name>, R, Output = never>({
  run,
  ...described
}: OwnDescribed<Name, Input, Encoded, Output> & Pick<Making<Input, Encoded, Output, R>, "run">): Tool<R> =>
  describe<Input, Encoded, Output>(described)(run);
