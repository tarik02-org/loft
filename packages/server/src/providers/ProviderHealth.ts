import { partsOf } from "@loft/domain/Model";
import type { ModelId } from "@loft/domain/Model";
import { isProviderFailure, ProviderIssue } from "@loft/domain/ProviderHealth";
import type { HealthKey } from "@loft/domain/ProviderHealth";
import type { FailureKind, PendingFailover, ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";

import { DataDirectory } from "../site/DataDirectory.ts";

interface Timing {
  readonly retryAfter?: number | undefined;
  readonly resetsAt?: number | undefined;
}

type Issue = ProviderIssue & { readonly resetsAt?: number };

export type Reservation =
  | { readonly _tag: "Blocked"; readonly issue: Issue }
  | {
      readonly _tag: "Reserved";
      readonly healthy: Effect.Effect<void>;
      readonly failed: (kind: FailureKind, timing?: Timing) => Effect.Effect<ProviderIssue | undefined>;
      readonly release: Effect.Effect<void>;
    };

export interface Health {
  readonly blocked: (model: ModelId) => Effect.Effect<Issue | undefined>;
  readonly current: (key: HealthKey) => Effect.Effect<ProviderIssue | undefined>;
  readonly answered: (id: ThreadId) => Effect.Effect<void>;
  readonly reserve: (model: ModelId, id: ThreadId) => Effect.Effect<Reservation, never, Scope.Scope>;
  readonly list: Effect.Effect<ReadonlyArray<ProviderIssue>>;
  readonly restore: (pending: PendingFailover) => Effect.Effect<ProviderIssue | undefined>;
  readonly reset: (key: HealthKey) => Effect.Effect<void>;
  readonly resetIfCurrent: (issue: ProviderIssue) => Effect.Effect<void>;
}

interface Circuit {
  active: number;
  probing: ThreadId | undefined;
  issue: Issue | undefined;
}

const deadline = (now: number, failures: number, { retryAfter, resetsAt }: Timing) => {
  const told = Math.max(now + (retryAfter ?? 0), resetsAt ?? 0);
  if (Number.isFinite(told) && told > now) {
    return told;
  }
  const minutes = failures === 1 ? 5 : failures === 2 ? 15 : 30;
  return now + Duration.toMillis(Duration.minutes(minutes));
};

const at = (issue: Issue, now: number): Issue =>
  issue.until !== null && issue.until <= now ? { ...issue, state: "half_open" } : issue;

const Snapshot = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      ...ProviderIssue.fields,
      resetsAt: Schema.optionalKey(Schema.Finite),
    }),
  ),
);

const decodeSnapshot = Schema.decodeEffect(Snapshot);
const encodeSnapshot = Schema.encodeEffect(Snapshot);

const make = (
  initial: ReadonlyArray<Issue> = [],
  save?: (issues: ReadonlyArray<Issue>) => Effect.Effect<void>,
): Health => {
  const auth = new Map<string, ProviderIssue>();
  const models = new Map<ModelId, Circuit>();

  for (const issue of initial) {
    if (issue.model === null) {
      auth.set(issue.provider, issue);
    } else {
      models.set(issue.model, { active: 0, probing: undefined, issue });
    }
  }

  const snapshot = () => {
    const issues = [...auth.values()];
    for (const { issue } of models.values()) {
      if (issue !== undefined) {
        issues.push(issue);
      }
    }
    return issues;
  };

  const list = Effect.map(Clock.currentTimeMillis, (now) => snapshot().map((issue) => at(issue, now)));

  const writes = Semaphore.makeUnsafe(1);
  let dirty = false;
  const change = <A>(update: (now: number) => A) => {
    const apply = Effect.map(Clock.currentTimeMillis, update);
    if (save === undefined) {
      return apply;
    }
    return Effect.gen(function* () {
      const result = yield* apply;
      if (dirty) {
        yield* save(snapshot());
        dirty = false;
      }
      return result;
    }).pipe((write) => writes.withPermit(write), Effect.uninterruptible);
  };

  // A pending decision outlives the process. A refused sign-in must still be visible to reset.
  const restore = ({ model, reason, until }: PendingFailover) =>
    change((now) => {
      const { provider } = partsOf(model);
      if (!isProviderFailure(reason) || (reason === "auth" && until !== null)) {
        return;
      }
      if (reason === "auth") {
        if (!auth.has(provider)) {
          dirty = true;
          auth.set(provider, { provider, model: null, reason, failures: 1, state: "auth_broken", until: null });
        }
        return auth.get(provider);
      }
      if (until === null || until <= now) {
        return;
      }
      const circuit = models.get(model) ?? { active: 0, probing: undefined, issue: undefined };
      if (circuit.issue === undefined || (circuit.issue.until ?? 0) < until) {
        // A live request can still fail, but a successful probe predates the restored limit.
        circuit.probing = undefined;
        dirty = true;
        circuit.issue = { provider, model, reason, failures: 1, state: "cooling", until };
        models.set(model, circuit);
      }
      return circuit.issue;
    });

  const lookup = ({ provider, model }: HealthKey) =>
    model === null ? auth.get(provider) : partsOf(model).provider === provider ? models.get(model)?.issue : undefined;
  const current = (key: HealthKey) => Effect.sync(() => lookup(key));

  const reset = (key: HealthKey, expected?: ProviderIssue) =>
    change(() => {
      if (expected !== undefined && lookup(key) !== expected) {
        return;
      }
      const { provider, model } = key;
      if (model === null) {
        dirty = true;
        auth.delete(provider);
      } else if (partsOf(model).provider === provider) {
        dirty = true;
        models.delete(model);
      }
    });
  const resetIfCurrent = (issue: ProviderIssue) => reset(issue, issue);

  const blocking = (model: ModelId, now: number) => {
    const broken = auth.get(partsOf(model).provider);
    const circuit = models.get(model);
    if (broken !== undefined || circuit?.issue === undefined) {
      return broken;
    }
    const issue = at(circuit.issue, now);
    return issue.state === "half_open" && circuit.probing === undefined ? undefined : issue;
  };

  const blocked = (model: ModelId) => Effect.map(Clock.currentTimeMillis, (now) => blocking(model, now));

  const answered = (id: ThreadId) =>
    change(() => {
      for (const circuit of models.values()) {
        if (circuit.probing === id) {
          circuit.probing = undefined;
          dirty = true;
          circuit.issue = undefined;
        }
      }
    });

  // Check and reserve in one synchronous step. A probe starts a new generation: an older answer cannot undo it.
  const begin = (model: ModelId, now: number, thread: ThreadId): Reservation => {
    const previous = models.get(model);
    const issue = blocking(model, now);
    if (issue !== undefined && (issue.state !== "half_open" || previous?.probing !== thread)) {
      return { _tag: "Blocked", issue };
    }
    const circuit: Circuit =
      previous !== undefined && (previous.issue === undefined || previous.probing === thread)
        ? previous
        : { active: 0, probing: previous === undefined ? undefined : thread, issue: previous?.issue };
    models.set(model, circuit);
    circuit.active++;
    let done = false;

    const finish = () => {
      if (done || models.get(model) !== circuit) {
        return false;
      }
      done = true;
      circuit.active--;
      if (circuit.active === 0) {
        circuit.probing = undefined;
      }
      return true;
    };

    const close = (success: boolean) =>
      change(() => {
        const probe = circuit.probing !== undefined;
        if (finish() && circuit.active === 0 && (circuit.issue === undefined || (success && probe))) {
          dirty ||= circuit.issue !== undefined;
          models.delete(model);
        }
      });

    const release = close(false);
    const failed = (reason: FailureKind, timing: Timing = {}) => {
      if (!isProviderFailure(reason)) {
        return Effect.as(release, undefined);
      }
      return change((time) => {
        if (!finish()) {
          return undefined;
        }
        const { provider } = partsOf(model);
        const failures = (circuit.issue?.failures ?? 0) + 1;
        if (reason === "auth") {
          const broken: ProviderIssue = {
            provider,
            model: null,
            reason,
            failures,
            state: "auth_broken",
            until: null,
          };
          dirty = true;
          auth.set(provider, broken);
          // Ignore late answers with the old credentials, but keep active cooldowns.
          for (const [id, other] of models) {
            if (partsOf(id).provider !== provider) {
              continue;
            }
            if (other.issue === undefined || (id === model && (other.issue.until ?? 0) <= time)) {
              models.delete(id);
            } else {
              models.set(id, { active: 0, probing: undefined, issue: other.issue });
            }
          }
          return broken;
        }
        const until = Math.max(circuit.issue?.until ?? 0, deadline(time, failures, timing));
        const limit = reason === "rate_limit" && timing.resetsAt !== undefined ? { resetsAt: timing.resetsAt } : {};
        dirty = true;
        circuit.issue = { provider, model, reason, failures, state: "cooling", until, ...limit };
        return circuit.issue;
      });
    };

    return { _tag: "Reserved", healthy: close(true), failed, release };
  };

  const reserve = (model: ModelId, id: ThreadId) =>
    Effect.acquireRelease(
      Effect.map(Clock.currentTimeMillis, (now) => begin(model, now, id)),
      (attempt) => (attempt._tag === "Reserved" ? attempt.release : Effect.void),
    );

  return { blocked, current, reserve, list, reset, resetIfCurrent, answered, restore };
};

export class ProviderHealth extends Context.Service<ProviderHealth, Health>()("@loft/server/providers/ProviderHealth") {
  static readonly layer = Layer.sync(ProviderHealth, () => make());

  static readonly live = Layer.effect(
    ProviderHealth,
    Effect.gen(function* () {
      if (Option.isNone(yield* Config.option(Config.Port("LOFT_CLUSTER_PORT")))) {
        return make();
      }
      const fs = yield* FileSystem.FileSystem;
      const file = `${(yield* DataDirectory).path}/provider-health.json`;
      const initial = (yield* fs.exists(file)) ? yield* decodeSnapshot(yield* fs.readFileString(file)) : [];

      return make(
        initial,
        Effect.fn("ProviderHealth.save")(function* (issues: ReadonlyArray<Issue>) {
          const json = yield* encodeSnapshot(issues);
          yield* fs.writeFileString(`${file}.tmp`, json);
          yield* fs.rename(`${file}.tmp`, file);
        }, Effect.orDie),
      );
    }).pipe(Effect.orDie),
  );
}
