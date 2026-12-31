import { CallId } from "@loft/domain/CallId";
import { modelIdOf } from "@loft/domain/Model";
import type { HarnessOptions } from "@earendil-works/pi-durable";
import type { Usage } from "@loft/domain/Engine";
import type { Work } from "@loft/engine/Engine";
import * as Effect from "effect/Effect";

/** Where Pi tells of what it does. */
type PiTelemetry = NonNullable<HarnessOptions["telemetry"]>;
type PiSpan = Parameters<Parameters<PiTelemetry["startSpan"]>[1]>[0];
type Attributes = Parameters<PiSpan["setAttributes"]>[0];

const count = (attributes: Attributes, key: string): number => {
  const value = attributes[key];
  return typeof value === "number" ? value : 0;
};

const usageOf = (attributes: Attributes): Usage | undefined => {
  const usage = {
    input: count(attributes, "usage.input"),
    output: count(attributes, "usage.output"),
    cacheRead: count(attributes, "usage.cache_read"),
    cacheWrite: count(attributes, "usage.cache_write"),
    cost: count(attributes, "usage.cost"),
  };
  return Object.values(usage).some((value) => value > 0) ? usage : undefined;
};

const outcomeOf = (outcome: unknown, isFailed: boolean) => {
  switch (outcome) {
    case "faulted":
    case "aborted":
      return outcome;
    case "done":
      return isFailed ? "failed" : "done";
    default:
      // It goes on another time, such as after a restart.
      return undefined;
  }
};

/** What a step of Pi was, once it is over: a call of a model, or of a tool that is not Loft's. */
const workOf = (
  name: string,
  attributes: Attributes,
  isFailed: boolean,
  times: { readonly from: number; readonly to: number },
  ownTools: ReadonlySet<string>,
  isOfLoft: (tool: string) => boolean,
  keptFor: number | undefined,
): Work | undefined => {
  if (name === "pi.ai.request" || name === "pi.ai.poll") {
    return {
      _tag: "ModelCall",
      model: modelIdOf(String(attributes["provider"]), String(attributes["model"])),
      ...times,
      outcome: String(attributes["stop"] ?? "error"),
      used: usageOf(attributes),
      // Providers count from the request on, however long the answer takes.
      ...(keptFor === undefined ? {} : { keptUntil: times.from + keptFor }),
    };
  }
  const tool = String(attributes["tool.name"]);
  if (
    name !== "pi.durable.phase" ||
    attributes["task.name"] !== "pi.tool" ||
    attributes["phase"] !== "call" ||
    isOfLoft(tool)
  ) {
    return undefined;
  }
  // A model can ask for a tool by any name, so only those there are get told.
  const isKnown = ownTools.has(tool);
  const outcome = outcomeOf(attributes["outcome"], isFailed || !isKnown);
  return outcome === undefined
    ? undefined
    : {
        _tag: "OwnCall",
        tool: isKnown ? tool : "unknown",
        callId: CallId.make(String(attributes["tool.call_id"])),
        ...times,
        outcome,
      };
};

/** Has Pi tell what it measures. The steps that it takes in between are left out, and all of its texts. */
export const makeTelemetry = (options: {
  readonly now: () => number;
  readonly measured: (work: Work) => void;
  /** Tools of Pi itself. */
  readonly ownTools: ReadonlySet<string>;
  readonly isOfLoft: (tool: string) => boolean;
  /** For how long the provider keeps what the model reads now, in milliseconds, if that is known. */
  readonly keptFor: () => number | undefined;
}): PiTelemetry => {
  const telemetry: PiTelemetry = {
    startSpan: (asked, callback) => {
      const from = options.now();
      let attributes: Attributes = { ...asked.attributes };
      let isFailed = false;
      const span: PiSpan = {
        ...telemetry,
        setAttributes: (more) => {
          attributes = { ...attributes, ...more };
        },
        setStatus: ({ status }) => {
          isFailed = status === "error";
        },
        // Of these nothing is kept: a model's first word and its blocks.
        addEvent: () => {},
        addLink: () => {},
      };
      return Effect.promise(() => Promise.resolve(callback(span))).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            const times = { from, to: options.now() };
            const { ownTools, isOfLoft, keptFor } = options;
            const work = workOf(asked.name, attributes, isFailed, times, ownTools, isOfLoft, keptFor());
            if (work !== undefined) {
              options.measured(work);
            }
          }),
        ),
        Effect.runPromise,
      );
    },
  };
  return telemetry;
};
