import { query } from "@anthropic-ai/claude-agent-sdk";
import type { Query, SDKControlInitializeResponse, Settings } from "@anthropic-ai/claude-agent-sdk";
import { HarnessKindId } from "@loft/domain/Harness";
import type { HarnessModel } from "@loft/domain/Harness";
import { Effort } from "@loft/domain/Model";
import { EngineFailed } from "@loft/engine/Engine";
import { Environments } from "@loft/plugin/server/Environments";
import { isOlder, makeHarnessHome, typed } from "@loft/plugin/server/HarnessHome";
import type { FoundHarness, HarnessRelease } from "@loft/plugin/server/HarnessHome";
import type { HarnessPlace, HarnessProgram } from "@loft/plugin/server/Harnesses";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import type { Seat } from "./Place.ts";
import { REGISTRY } from "../registry.ts";
import { BUILDS, CLAUDE_CODE, hexOf, makerAt, packageAt } from "./builds.ts";
import { makeHostProcess } from "./hostProcess.ts";
import { QUIET } from "./isolation.ts";

export const KIND = HarnessKindId.make("claude-code");
const NAME = "Claude Code";
const FILE = "claude";

/** What it keeps its sessions under, in its own folder. */
const PROJECT = "loft";

/** In its folder. */
const PARTS = ["home", "claude", "work", "tmp"];

/** The person signs in to the program with an account, so what else could tell it who asks does not count. */
const NOT_SIGNED_IN_BY = {
  ANTHROPIC_API_KEY: "",
  ANTHROPIC_AUTH_TOKEN: "",
  ANTHROPIC_BASE_URL: "",
  ANTHROPIC_MODEL: "",
  CLAUDE_CODE_OAUTH_TOKEN: "",
  CLAUDE_CODE_USE_BEDROCK: "",
  CLAUDE_CODE_USE_FOUNDRY: "",
  CLAUDE_CODE_USE_VERTEX: "",
};

const TIME_TO_ANSWER = Duration.seconds(30);

/** The one that the SDK is made for, from where the server gets its own: the archive is the same. */
const releaseBy = (registry: Effect.Effect<string | undefined>): HarnessRelease => ({
  name: NAME,
  version: CLAUDE_CODE,
  file: FILE,
  // The archive, and what is in it.
  room: 520 * 1024 * 1024,
  buildFor: Effect.fnUntraced(function* (platform) {
    const integrity = BUILDS[platform];
    if (integrity === undefined) {
      return undefined;
    }
    const from = (yield* registry) ?? REGISTRY;
    return { ...packageAt(from, platform), sum: ["512", hexOf(integrity)] };
  }),
  maker: makerAt(Effect.map(registry, (address) => address ?? REGISTRY)),
});

const Status = Schema.Struct({
  loggedIn: Schema.Boolean,
  loginExpiresAt: Schema.optionalKey(Schema.NullOr(Schema.Union([Schema.String, Schema.Finite]))),
});
const decodeStatus = Schema.decodeUnknownOption(Schema.fromJsonString(Status));
const isEffort = Schema.is(Effort);

const untilIn = ({ loginExpiresAt }: typeof Status.Type): number | null =>
  Option.match(Option.flatMap(Option.fromNullishOr(loginExpiresAt), DateTime.make), {
    onNone: () => null,
    onSome: DateTime.toEpochMillis,
  });

/** One of them is only what it takes if nobody says which. */
const modelsIn = ({ models, fast_mode_disabled_reason }: SDKControlInitializeResponse): ReadonlyArray<HarnessModel> =>
  models
    .filter(({ value }) => value !== "default")
    .map(({ value, displayName, resolvedModel, supportedEffortLevels, supportsFastMode }) =>
      Object.assign(
        {
          id: value,
          name: displayName,
          efforts: supportedEffortLevels?.filter(isEffort) ?? null,
        },
        supportsFastMode && fast_mode_disabled_reason === undefined ? { fast: true } : {},
        resolvedModel === undefined ? {} : { made: `anthropic/${resolvedModel.replace(/\[.*\]$/, "")}` },
      ),
    );

const variablesOf = ({ folder }: Pick<FoundHarness, "folder">): Readonly<Record<string, string>> => ({
  ...QUIET,
  ...NOT_SIGNED_IN_BY,
  HOME: `${folder}/home`,
  CLAUDE_CONFIG_DIR: `${folder}/claude`,
  CLAUDE_CODE_TMPDIR: `${folder}/tmp`,
  CLAUDE_CODE_PROJECT_DIR_NAME: PROJECT,
});

/** The program of its maker on a machine where somebody has signed in to it, and what Loft does with it there. */
export const makeClaudeCode = Effect.fn("makeClaudeCode")(function* (
  /** The address that a person has set for downloads. Without one, npm's own. */
  registry: Effect.Effect<string | undefined>,
) {
  const { open } = yield* Environments;

  const { ready, whereabouts, programOf, printed, newest } = yield* makeHarnessHome(releaseBy(registry), PARTS);

  /** Where the SDK's program runs, with these variables beside those that it has there anyway. */
  const seat = Effect.fnUntraced(function* (
    { environment }: Pick<HarnessPlace, "environment">,
    found: FoundHarness,
    env: Readonly<Record<string, string>>,
    onStderr: (text: string) => void,
  ) {
    const { start, end } = yield* makeHostProcess((what, on) => open(environment, what, on), onStderr);
    return {
      options: {
        cwd: `${found.folder}/work`,
        env: { ...env, ...variablesOf(found) },
        pathToClaudeCodeExecutable: found.program,
        spawnClaudeCodeProcess: start,
      },
      end,
    } satisfies Seat;
  });

  /** Asks a program that is started for it, and ends then. No model is asked anything. */
  const askedOf = Effect.fnUntraced(function* <A>(
    place: Pick<HarnessPlace, "environment">,
    found: FoundHarness,
    question: (running: Query) => Promise<A>,
    settings?: Settings,
  ) {
    const { options, end } = yield* seat(place, found, {}, () => {});
    const running = query({
      prompt: Stream.toAsyncIterable(Stream.never),
      options: {
        ...options,
        tools: [],
        settingSources: [],
        strictMcpConfig: true,
        persistSession: false,
        ...(settings === undefined ? {} : { settings, settingsDelivery: "initialize" }),
      },
    });
    yield* Effect.addFinalizer(() =>
      Effect.andThen(
        end,
        Effect.sync(() => {
          running.close();
        }),
      ),
    );
    return yield* Effect.tryPromise(() => question(running)).pipe(Effect.timeout(TIME_TO_ANSWER));
  }, Effect.scoped);

  const program: HarnessProgram = {
    id: KIND,
    name: NAME,
    version: CLAUDE_CODE,
    home: "https://code.claude.com/docs/en/setup",
    mark: "Claude",
    newest,
    // The home last: a shell finds `~` by it.
    signIn: ({ folder, ...place }) =>
      `CLAUDE_CONFIG_DIR=${typed(`${folder}/claude`)} HOME=${typed(`${folder}/home`)} ${typed(programOf({ folder, ...place }))} auth login`,
    look: Effect.fn("ClaudeCode.look")(function* (place) {
      const where = yield* whereabouts(place);
      if (where._tag === "Elsewhere") {
        return { state: where.state };
      }
      const { found } = where;
      const command = found.program;
      const [said, status] = yield* Effect.all(
        [
          printed(place, [command, "--version"], variablesOf(found)),
          printed(place, [command, "auth", "status"], variablesOf(found)),
        ],
        { concurrency: "unbounded" },
      );
      const version = /\d+(?:\.\d+)+/.exec(said.text)?.[0];
      if (version === undefined) {
        const { troubles, exitCode } = said;
        return { state: { _tag: "Failed", detail: troubles === "" ? `It ended with ${exitCode}.` : troubles } };
      }
      if (isOlder(version, CLAUDE_CODE)) {
        return { state: { _tag: "TooOld", version, least: CLAUDE_CODE } };
      }
      const signedIn = Option.filter(decodeStatus(status.text), ({ loggedIn }) => loggedIn);
      if (Option.isNone(signedIn)) {
        return { state: { _tag: "SignedOut", version } };
      }
      // Without opting in, the SDK says only that it needs an opt-in, not whether the account allows fast mode.
      const asked = yield* askedOf(place, found, (running) => running.initializationResult(), { fastMode: true }).pipe(
        Effect.tapError((error) => Effect.logWarning("Claude Code did not say which models it has", { error })),
        Effect.option,
      );
      const until = untilIn(signedIn.value);
      // It also has the person's address, which nobody here needs.
      const plan = Option.match(asked, {
        onNone: () => null,
        onSome: ({ account }) => account.subscriptionType ?? null,
      });
      return {
        state: { _tag: "Ready", version, plan, until },
        ...(Option.isNone(asked) ? {} : { models: modelsIn(asked.value) }),
      };
    }),
  };

  return {
    program,
    ready,
    seat,
    /** What is used of the account's plan, by a program that is started to be asked. Nothing if there is none yet. */
    usageAt: Effect.fn("ClaudeCode.usageAt")(
      function* (place: HarnessPlace) {
        const where = yield* whereabouts(place);
        return where._tag === "Elsewhere"
          ? undefined
          : yield* askedOf(place, where.found, (running) =>
              running.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }),
            );
      },
      Effect.mapError((cause) => new EngineFailed({ operation: "count", cause })),
    ),
    /** Deletes a session there, by the names that it gives its files. */
    forget: Effect.fnUntraced(function* (place: HarnessPlace, native: string) {
      const { folder } = yield* ready(place);
      const session = `${folder}/claude/projects/${PROJECT}/${native}`;
      yield* printed(place, ["rm", "-rf", `${session}.jsonl`, session]);
    }),
  };
});
export type ClaudeCode = Effect.Success<ReturnType<typeof makeClaudeCode>>;
