import { HarnessKindId } from "@loft/domain/Harness";
import type { HarnessModel } from "@loft/domain/Harness";
import { Effort } from "@loft/domain/Model";
import { isOlder, typed } from "@loft/plugin/server/HarnessHome";
import type { HarnessHome, HarnessRelease } from "@loft/plugin/server/HarnessHome";
import type { HarnessProgram } from "@loft/plugin/server/Harnesses";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import { variablesOf } from "./HostServers.ts";
import type { HostServers } from "./HostServers.ts";
import type { Model } from "./api.ts";
import { buildFor, MAKER, VERSION } from "./builds.ts";

export const KIND = HarnessKindId.make("opencode");
const NAME = "OpenCode";

export const RELEASE: HarnessRelease = {
  name: NAME,
  version: VERSION,
  file: "opencode",
  // The archive, and what is in it.
  room: 260 * 1024 * 1024,
  buildFor: (platform) => Effect.succeed(buildFor(platform)),
  maker: MAKER,
};
/** In its folder. */
export const PARTS = ["home", "data", "config", "state", "cache", "tmp", "work"];

/** Its maker's own service. It offers some models to everybody, for what they say there. */
const OWN = "opencode";
const isEffort = Schema.is(Effort);

const modelOf = ({ id, providerID, name, canonical, variants }: Model): HarnessModel => ({
  id: `${providerID}/${id}`,
  name,
  made: canonical ?? `${providerID}/${id}`,
  efforts: variants?.map((variant) => variant.id).filter(isEffort) ?? null,
});

/** What Loft knows of the program, and how it asks it. All of that is by the server of the account. */
export const makeProgram = ({
  home: { whereabouts, printed, programOf, newest },
  servers,
}: {
  readonly home: HarnessHome;
  readonly servers: HostServers;
}): HarnessProgram => ({
  id: KIND,
  name: NAME,
  version: VERSION,
  home: "https://opencode.ai/docs",
  mark: NAME,
  newest,
  // The home last: a shell finds `~` by it. Without `--standalone` a server of its own would stay behind.
  signIn: ({ folder, ...place }) =>
    `XDG_DATA_HOME=${typed(`${folder}/data`)} XDG_CONFIG_HOME=${typed(`${folder}/config`)} HOME=${typed(`${folder}/home`)} ${typed(programOf({ folder, ...place }))} auth login --standalone`,
  look: Effect.fn("OpenCode.look")(function* (place) {
    const where = yield* whereabouts(place);
    if (where._tag === "Elsewhere") {
      return { state: where.state };
    }
    const { folder, program } = where.found;
    const { text, troubles, exitCode } = yield* printed(place, [program, "--version"], variablesOf(folder));
    const version = /\d+(?:\.\d+)+/.exec(text)?.[0];
    if (version === undefined) {
      return { state: { _tag: "Failed", detail: troubles === "" ? `It ended with ${exitCode}.` : troubles } };
    }
    if (isOlder(version, VERSION)) {
      return { state: { _tag: "TooOld", version, least: VERSION } };
    }
    return yield* Effect.gen(function* () {
      const { api } = yield* servers.of(place);
      const directory = `${folder}/work`;
      // It begins to look for them as it is asked, and those that everybody has are there first.
      let before = -1;
      const all = yield* api.models(directory).pipe(
        Effect.repeat({
          until: (some) => {
            const isWhole = some.length === before && some.some(({ providerID }) => providerID !== OWN);
            before = some.length;
            return isWhole;
          },
          schedule: Schedule.spaced("300 millis"),
          times: 10,
        }),
      );
      const services = yield* api.signedInTo(directory);
      const isOwn = services.some(({ id }) => id === OWN);
      const models = all
        .filter(({ enabled, capabilities }) => enabled !== false && capabilities?.tools !== false)
        .filter(({ providerID }) => providerID !== OWN || isOwn)
        .map(modelOf);
      if (models.length === 0) {
        return { state: { _tag: "SignedOut", version } as const, models };
      }
      const plan = services.length === 0 ? null : services.map(({ name }) => name).join(", ");
      return { state: { _tag: "Ready", version, plan, until: null } as const, models };
    }).pipe(
      Effect.scoped,
      Effect.catchTags({
        Unreached: ({ reason }) => Effect.succeed({ state: { _tag: "Failed", detail: reason } as const }),
        ApiFailed: ({ operation, cause }) =>
          Effect.as(Effect.logWarning("OpenCode did not say what it has", { operation, cause }), {
            state: { _tag: "Failed", detail: "It does not answer as it should." } as const,
          }),
      }),
    );
  }),
});
