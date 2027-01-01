import { ComputerRpcs } from "@loft/domain/ComputerRpcs";
import type { EnvironmentId, Target } from "@loft/domain/Environment";
import { EnvironmentRpcs } from "@loft/domain/EnvironmentRpcs";
import { NotFound, Rejected } from "@loft/domain/error";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import { Catalog } from "../catalog/Catalog.ts";
import { Changes } from "../changes/Changes.ts";
import { Machines } from "../machines/Machines.ts";
import { ask, orDieAway } from "@loft/database/Store";
import { atomically } from "@loft/database/statements";
import { once } from "@loft/database/once";
import { OwnTls } from "../secrets/OwnTls.ts";
import { unavailable } from "./failures.ts";
import { ComputerLinks } from "./ComputerLinks.ts";
import { ProgramFiles } from "./ProgramFiles.ts";
import { ComputerStore } from "./ComputerStore.ts";
import { EnvironmentConnections } from "./EnvironmentConnections.ts";
import { SshVisits } from "../ssh/SshVisits.ts";
import { SshPlaces } from "./SshPlaces.ts";
import { EnvironmentVitals } from "../vitals/EnvironmentVitals.ts";

const templateOf = (target: Target) => (target._tag === "Made" ? target.templateId : null);
const isLocal = (target: Target) => target._tag === "Local";
const isComputer = (target: Target) => target._tag === "Computer";

/** So long a computer may take to make another key, and how often it is looked whether it has. */
const PATIENCE = Duration.seconds(10);
const LOOKS = Duration.millis(200);

const LOCAL_BY_DEPLOYING = "Whether there is one on the server itself is said where Loft is deployed";

export const environmentRpcs = EnvironmentRpcs.toLayer(
  Effect.gen(function* () {
    const store = yield* Catalog;
    const reach = yield* EnvironmentConnections;
    const machines = yield* Machines;
    const changes = yield* Changes;
    const links = yield* ComputerLinks;
    const vitals = yield* EnvironmentVitals;
    const visits = yield* SshVisits;
    const places = yield* SshPlaces;
    const resolved = (target: Target): Effect.Effect<Target, Rejected> =>
      target._tag === "Ssh" ? places.resolved(target) : Effect.succeed(target);
    return EnvironmentRpcs.of({
      "environments.list": () => store.environments,
      "environments.create": ({ newId, ...environment }) =>
        environment.target._tag === "Made"
          ? Effect.fail(new Rejected({ reason: { _tag: "Invalid" }, detail: "Create it from its template instead" }))
          : isComputer(environment.target)
            ? Effect.fail(new Rejected({ reason: { _tag: "Invalid" }, detail: "Connect it from the computer instead" }))
            : isLocal(environment.target)
              ? Effect.fail(new Rejected({ reason: { _tag: "Invalid" }, detail: LOCAL_BY_DEPLOYING }))
              : once(
                  newId,
                  (id) => Effect.map(store.environments, (all) => all.find((one) => one.id === id)),
                  Effect.flatMap(resolved(environment.target), (target) =>
                    store.createEnvironment({ ...environment, target }, newId),
                  ),
                ),
      "environments.update": Effect.fnUntraced(function* ({ environmentId, ...environment }) {
        const existing = yield* store.environment(environmentId);
        const { target } = existing;
        if (templateOf(target) !== templateOf(environment.target)) {
          return yield* new Rejected({
            reason: { _tag: "Invalid" },
            detail: "A sandbox can't be turned into another kind of environment",
          });
        }
        if (isComputer(target) !== isComputer(environment.target)) {
          return yield* new Rejected({
            reason: { _tag: "Invalid" },
            detail: "A computer with Loft Link can't be turned into another kind of environment",
          });
        }
        if (isLocal(target) !== isLocal(environment.target)) {
          return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: LOCAL_BY_DEPLOYING });
        }
        // One that follows something goes on to do so, and while the plugin is off what is known of it stays.
        const isFollowing = target._tag === "Ssh" && target.follows !== undefined;
        const isNamed =
          target._tag === "Made" &&
          (environment.name !== existing.name ||
            target.isNamed === true ||
            (environment.target._tag === "Made" && environment.target.isNamed === true));
        const wanted =
          target._tag === "Made"
            ? { _tag: "Made" as const, templateId: target.templateId, ...(isNamed ? { isNamed: true as const } : {}) }
            : isFollowing
              ? target
              : yield* resolved(environment.target);
        const updated = yield* store.updateEnvironment(environmentId, { ...environment, target: wanted });
        if (target._tag !== "Made") {
          yield* reach.forget(updated.id);
        }
        return updated;
      }),
      "environments.remove": Effect.fnUntraced(function* ({ environmentId }) {
        // By itself, as the list leaves out one whose row is broken, and its machine would stay.
        const found = yield* store.environment(environmentId).pipe(Effect.catchTag("NotFound", () => Effect.undefined));
        if (found?.target._tag === "Made") {
          // Somebody may have been faster.
          return yield* Effect.ignore(machines.remove(found.id));
        }
        if (found !== undefined && isLocal(found.target) && found.isTurnedOff !== true) {
          return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: LOCAL_BY_DEPLOYING });
        }
        yield* store.removeEnvironment(environmentId);
        yield* reach.forget(environmentId);
        // One that is away hears of it when it calls again.
        return yield* links.dismiss;
      }),
      "environments.vitals": () => vitals.follow,
      "environments.visits": () => visits.list,
      "environments.status": ({ environmentId }) => Effect.flatMap(store.environment(environmentId), reach.status),
      "environments.hostKey": ({ environmentId }) =>
        Effect.flatMap(store.environment(environmentId), reach.scanHostKey),
      "environments.trustHostKey": ({ environmentId, ...key }) =>
        store.environment(environmentId).pipe(
          Effect.flatMap((found) => reach.trustHostKey(found, key)),
          // Trusted keys are in a file, so the database does not tell of them.
          Effect.tap(changes.tell("environments")),
        ),
    });
  }),
);

export const computerRpcs = ComputerRpcs.toLayer(
  Effect.gen(function* () {
    const catalog = yield* Catalog;
    const links = yield* ComputerLinks;
    const ownTls = yield* OwnTls;
    const store = yield* ComputerStore;
    const files = yield* ProgramFiles;
    const tell = (word: "pause" | "resume" | "stop" | "newKey") =>
      Effect.fnUntraced(function* ({ environmentId }: { readonly environmentId: EnvironmentId }) {
        const environment = yield* catalog.environment(environmentId);
        yield* links.check(environment, { evenIfPaused: true });
        yield* links.say(environmentId, word);
      });
    return ComputerRpcs.of({
      "computers.list": () => links.list,
      "computers.waiting": () => links.waiting,
      "computers.invite": Effect.fnUntraced(function* ({ isBrought }) {
        return !isBrought && (yield* files.hashes("loft")) === undefined
          ? yield* new Rejected({
              reason: { _tag: "Invalid" },
              detail: "This Loft was built without Loft Link, so you can't download it here",
            })
          : { ...(yield* links.invite), pin: (yield* ownTls.offered) ?? null };
      }),
      "computers.invitation": () => links.invitation,
      "computers.uninvite": () => links.uninvite,
      "computers.allow": ({ newId, key, name, zones }) =>
        once(
          newId,
          (id) => Effect.map(catalog.environments, (all) => all.find((one) => one.id === id)),
          Effect.gen(function* () {
            const waiting = (yield* links.waiting).find((one) => one.key === key);
            if (waiting === undefined) {
              return yield* new NotFound({ entity: "Computer", id: name });
            }
            const environment = yield* orDieAway(
              atomically(
                Effect.gen(function* () {
                  const made = yield* catalog.createEnvironment({ name, zones, target: { _tag: "Computer" } }, newId);
                  yield* store.add({ ...waiting, environmentId: made.id });
                  return made;
                }),
              ),
            );
            yield* links.allowed(key, environment.id);
            return environment;
          }),
        ),
      "computers.deny": ({ key }) => links.deny(key),
      "computers.pause": tell("pause"),
      "computers.resume": tell("resume"),
      "computers.stop": tell("stop"),
      "computers.newKey": Effect.fnUntraced(function* ({ environmentId }) {
        const key = Effect.map(ask(store.get(environmentId)), (computer) => computer?.key);
        const before = yield* key;
        yield* tell("newKey")({ environmentId });
        yield* key.pipe(
          Effect.delay(LOOKS),
          Effect.repeat({ until: (now) => now !== before }),
          Effect.timeoutOrElse({
            duration: PATIENCE,
            orElse: () =>
              Effect.flatMap(catalog.environment(environmentId), (environment) =>
                unavailable(environment, "Unreachable", "it didn't create a new key. Its Loft Link may be too old"),
              ),
          }),
        );
      }),
    });
  }),
);
