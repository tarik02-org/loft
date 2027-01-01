import { partsOf } from "@loft/domain/Model";
import type { ModelId } from "@loft/domain/Model";
import { isProviderFailure } from "@loft/domain/ProviderHealth";
import type { HealthKey, ProviderIssue } from "@loft/domain/ProviderHealth";
import type { FailureKind } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";

interface Timing {
  readonly retryAfter?: number | undefined;
  readonly resetsAt?: number | undefined;
}

export type Reservation =
  | { readonly _tag: "Blocked"; readonly issue: ProviderIssue }
  | {
      readonly _tag: "Reserved";
      readonly healthy: Effect.Effect<void>;
      readonly failed: (kind: FailureKind, timing?: Timing) => Effect.Effect<ProviderIssue | undefined>;
      readonly release: Effect.Effect<void>;
    };

export interface Health {
  readonly blocked: (model: ModelId) => Effect.Effect<ProviderIssue | undefined>;
  readonly reserve: (model: ModelId) => Effect.Effect<Reservation, never, Scope.Scope>;
  readonly list: Effect.Effect<ReadonlyArray<ProviderIssue>>;
  readonly reset: (key: HealthKey) => Effect.Effect<void>;
}

interface Circuit {
  active: number;
  probing: boolean;
  issue: ProviderIssue | undefined;
}

const deadline = (now: number, failures: number, { retryAfter, resetsAt }: Timing) => {
  const told = Math.max(now + (retryAfter ?? 0), resetsAt ?? 0);
  if (Number.isFinite(told) && told > now) {
    return told;
  }
  const minutes = failures === 1 ? 5 : failures === 2 ? 15 : 30;
  return now + Duration.toMillis(Duration.minutes(minutes));
};

const at = (issue: ProviderIssue, now: number): ProviderIssue =>
  issue.until !== null && issue.until <= now ? { ...issue, state: "half_open" } : issue;

const make = (): Health => {
  const auth = new Map<string, ProviderIssue>();
  const models = new Map<ModelId, Circuit>();

  const list = Effect.map(Clock.currentTimeMillis, (now) => {
    const issues = [...auth.values()];
    for (const { issue } of models.values()) {
      if (issue !== undefined) {
        issues.push(at(issue, now));
      }
    }
    return issues;
  });

  const reset = ({ provider, model }: HealthKey) =>
    Effect.sync(() => {
      if (model === null) {
        auth.delete(provider);
      } else if (partsOf(model).provider === provider) {
        models.delete(model);
      }
    });

  const blocking = (model: ModelId, now: number) => {
    const broken = auth.get(partsOf(model).provider);
    const circuit = models.get(model);
    if (broken !== undefined || circuit?.issue === undefined) {
      return broken;
    }
    const issue = at(circuit.issue, now);
    return issue.state === "half_open" && !circuit.probing ? undefined : issue;
  };

  const blocked = (model: ModelId) => Effect.map(Clock.currentTimeMillis, (now) => blocking(model, now));

  // Check and reserve in one synchronous step. A probe starts a new generation: an older answer cannot undo it.
  const begin = (model: ModelId, now: number): Reservation => {
    const issue = blocking(model, now);
    if (issue !== undefined) {
      return { _tag: "Blocked", issue };
    }
    const previous = models.get(model);
    const circuit: Circuit =
      previous !== undefined && previous.issue === undefined
        ? previous
        : { active: 0, probing: previous !== undefined, issue: previous?.issue };
    models.set(model, circuit);
    circuit.active++;
    let done = false;

    const finish = () => {
      if (done || models.get(model) !== circuit) {
        return false;
      }
      done = true;
      circuit.active--;
      circuit.probing = false;
      return true;
    };

    const close = (success: boolean) =>
      Effect.sync(() => {
        const probe = circuit.probing;
        if (finish() && circuit.active === 0 && (circuit.issue === undefined || (success && probe))) {
          models.delete(model);
        }
      });

    const release = close(false);
    const failed = (reason: FailureKind, timing: Timing = {}) => {
      if (!isProviderFailure(reason)) {
        return Effect.as(release, undefined);
      }
      return Effect.map(Clock.currentTimeMillis, (time) => {
        if (!finish()) {
          return undefined;
        }
        const { provider } = partsOf(model);
        const failures = (circuit.issue?.failures ?? 0) + 1;
        if (reason === "auth") {
          const broken: ProviderIssue = { provider, model: null, reason, failures, state: "auth_broken", until: null };
          auth.set(provider, broken);
          // Ignore late answers with the old credentials, but keep other models' cooldowns.
          for (const [id, other] of models) {
            if (partsOf(id).provider !== provider) {
              continue;
            }
            if (id === model || other.issue === undefined) {
              models.delete(id);
            } else {
              models.set(id, { active: 0, probing: false, issue: other.issue });
            }
          }
          return broken;
        }
        const until = Math.max(circuit.issue?.until ?? 0, deadline(time, failures, timing));
        circuit.issue = { provider, model, reason, failures, state: "cooling", until };
        return circuit.issue;
      });
    };

    return { _tag: "Reserved", healthy: close(true), failed, release };
  };

  const reserve = (model: ModelId) =>
    Effect.acquireRelease(
      Effect.map(Clock.currentTimeMillis, (now) => begin(model, now)),
      (attempt) => (attempt._tag === "Reserved" ? attempt.release : Effect.void),
    );

  return { blocked, reserve, list, reset };
};

export class ProviderHealth extends Context.Service<ProviderHealth, Health>()("@loft/server/providers/ProviderHealth") {
  static readonly layer = Layer.sync(ProviderHealth, make);
}
