import { HarnessKindId } from "@loft/domain/Harness";
import type { HarnessModel } from "@loft/domain/Harness";
import { Effort } from "@loft/domain/Model";
import { isOlder, typed } from "@loft/plugin/server/HarnessHome";
import type { HarnessHome, HarnessRelease } from "@loft/plugin/server/HarnessHome";
import type { HarnessPlace, HarnessProgram } from "@loft/plugin/server/Harnesses";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

import type { AcpFailed, AcpProgram, Unreached } from "./AcpProgram.ts";
import { buildFor, MAKER, VERSION } from "./builds.ts";

export const KIND = HarnessKindId.make("antigravity");
const NAME = "Antigravity";

export const RELEASE: HarnessRelease = {
  name: NAME,
  version: VERSION,
  file: "antigravity",
  // The archive, and what is in it.
  room: 480 * 1024 * 1024,
  buildFor: (platform) => Effect.succeed(buildFor(platform)),
  maker: MAKER,
};
/** In its folder. */
export const PARTS = ["home", "work", "tmp"];

/** Its sign-in is a file in its home. Else it would be in the keychain of the machine, where all accounts have one name. */
const OWN = { AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1", AGY_CLI_DISABLE_AUTO_UPDATE: "1" };

export const variablesOf = (folder: string): Readonly<Record<string, string>> => ({
  ...OWN,
  HOME: `${folder}/home`,
  TMPDIR: `${folder}/tmp`,
  // The person signs in with an account, so a key that the machine has for something else does not count.
  GEMINI_API_KEY: "",
  GOOGLE_API_KEY: "",
  GOOGLE_APPLICATION_CREDENTIALS: "",
  AGY_ADC_AUTH: "",
});

const isEffort = Schema.is(Effort);
/** `gemini-4-neon-high`, and `Gemini 4 Neon (High)`. */
const NAMED = /^(?<id>.+)-(?<effort>[a-z]+)$/;
const EFFORT_IN_NAME = / \([^()]*\)$/;

const Models = Schema.Struct({
  models: Schema.Struct({
    availableModels: Schema.Array(Schema.Struct({ modelId: Schema.NonEmptyString, name: Schema.String })),
  }),
});
const decodeModels = Schema.decodeUnknownEffect(Models);

/** It has one for each effort, which is the last part of its name. */
export const modelsIn = (all: (typeof Models.Type)["models"]["availableModels"]): ReadonlyArray<HarnessModel> => {
  const models = new Map<string, { name: string; efforts: Array<Effort> }>();
  for (const { modelId, name } of all) {
    const { id = modelId, effort } = NAMED.exec(modelId)?.groups ?? {};
    const isWithEffort = isEffort(effort);
    const key = isWithEffort ? id : modelId;
    const model = models.get(key) ?? { name: isWithEffort ? name.replace(EFFORT_IN_NAME, "") : name, efforts: [] };
    models.set(key, model);
    if (isWithEffort) {
      model.efforts.push(effort);
    }
  }
  return [...models].map(([id, { name, efforts }]) =>
    Object.assign({ id, name, efforts }, id.startsWith("gemini-") ? { made: `google/${id}` } : {}),
  );
};

/** What Loft knows of the program, and how it asks it. */
export const makeProgram = ({
  home: { whereabouts, printed, programOf, newest },
  start,
}: {
  readonly home: HarnessHome;
  /** Its ACP, without an agent of Loft. */
  readonly start: (place: HarnessPlace) => Effect.Effect<AcpProgram, Unreached, Scope.Scope>;
}): HarnessProgram => ({
  id: KIND,
  name: NAME,
  version: VERSION,
  home: "https://antigravity.google/docs/cli",
  mark: NAME,
  newest,
  // The home last: a shell finds `~` by it.
  signIn: ({ folder, ...place }) =>
    `${Object.entries(OWN)
      .map(([name, value]) => `${name}=${value}`)
      .join(" ")} HOME=${typed(`${folder}/home`)} ${typed(programOf({ folder, ...place }))} login --no-browser`,
  look: Effect.fn("Antigravity.look")(function* (place) {
    const where = yield* whereabouts(place);
    if (where._tag === "Elsewhere") {
      return { state: where.state };
    }
    const { folder, program } = where.found;
    const [said, signedIn] = yield* Effect.all(
      [
        printed(place, [program, "--version"], variablesOf(folder)),
        printed(place, [program, "login", "--status"], variablesOf(folder)),
      ],
      { concurrency: "unbounded" },
    );
    const version = /\d+(?:\.\d+)+/.exec(said.text)?.[0];
    if (version === undefined) {
      const { troubles, exitCode } = said;
      return { state: { _tag: "Failed", detail: troubles === "" ? `It ended with ${exitCode}.` : troubles } };
    }
    if (isOlder(version, VERSION)) {
      return { state: { _tag: "TooOld", version, least: VERSION } };
    }
    if (signedIn.exitCode !== 0) {
      return { state: { _tag: "SignedOut", version } };
    }
    const models = yield* start(place).pipe(
      // Nobody says a word in it, so it keeps nothing of that.
      Effect.flatMap(({ ask }) => ask("session/new", { cwd: `${folder}/work`, mcpServers: [] })),
      Effect.flatMap(decodeModels),
      Effect.map((told) => modelsIn(told.models.availableModels)),
      Effect.scoped,
      Effect.tapError((error: AcpFailed | Unreached | Schema.SchemaError) =>
        Effect.logWarning("Antigravity did not say which models it has", { error }),
      ),
      Effect.option,
    );
    return {
      state: { _tag: "Ready", version, plan: null, until: null },
      ...(models._tag === "None" ? {} : { models: models.value }),
    };
  }),
});
