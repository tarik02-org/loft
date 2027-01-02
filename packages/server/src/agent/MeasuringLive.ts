import { partsOf } from "@loft/domain/Model";
import type { Usage } from "@loft/domain/Engine";
import type { Work } from "@loft/engine/Engine";
import type * as Thread from "@loft/domain/Thread";
import type { Tool } from "@loft/engine/Tool";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { identity } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Tracer from "effect/Tracer";

import { Measuring } from "./Measuring.ts";
import type { Run } from "./Measuring.ts";

/** Why is not told: it may repeat anything, what a provider answered or a tool. */
class ModelCallFailed extends Schema.TaggedError<ModelCallFailed>()("ModelCallFailed", {}) {}
class ToolCallFailed extends Schema.TaggedError<ToolCallFailed>()("ToolCallFailed", {}) {}

const callTime = Metric.histogram("loft.model.call.duration", {
  description: "How long calls of models took, by how they ended",
  attributes: { unit: "ms" },
  boundaries: [250, 500, 1000, 2500, 5000, 10_000, 20_000, 40_000, 80_000, 160_000, 320_000],
});
const tokens = Metric.counter("loft.model.tokens", {
  description: "Tokens that models took and gave",
  incremental: true,
});
const toolCalls = Metric.counter("loft.tool.calls", {
  description: "Calls of tools by agents, by how they ended",
  incremental: true,
});

/** What a call used: the metric's name for it, and that of OpenTelemetry. */
const USED = [
  ["input", "input", "gen_ai.usage.input_tokens"],
  ["output", "output", "gen_ai.usage.output_tokens"],
  ["cacheRead", "cache_read", "gen_ai.usage.cache_read.input_tokens"],
  ["cacheWrite", "cache_write", "gen_ai.usage.cache_creation.input_tokens"],
] as const satisfies ReadonlyArray<readonly [keyof Usage, string, string]>;

type Outcome = Extract<Work, { readonly _tag: "OwnCall" }>["outcome"];

const countCall = (tool: string, outcome: Outcome) =>
  Metric.update(Metric.withAttributes(toolCalls, { tool, outcome }), 1);

const nanos = (milliseconds: number) => BigInt(Math.round(milliseconds * 1000)) * 1000n;

export const makeMeasuring = Effect.fn("makeMeasuring")(function* () {
  const tracer = yield* Tracer.Tracer;
  /** The latest run of each thread that has one. */
  const current = new Map<Thread.ThreadId, Run>();

  const spanOf = (run: Run | undefined, name: string, kind: Tracer.SpanKind, from: number) =>
    tracer.span({
      name,
      kind,
      parent: Option.fromUndefinedOr(run?.span),
      annotations: Context.empty(),
      links: [],
      startTime: nanos(from),
      root: false,
      sampled: run?.span.sampled ?? true,
    });

  /** What an engine measured itself, once it is over. */
  const measured = Effect.fnUntraced(function* (id: Thread.ThreadId, work: Work) {
    const run = current.get(id);
    if (work._tag === "OwnCall") {
      const { tool, callId, outcome, from, to } = work;
      yield* countCall(tool, outcome);
      const span = spanOf(run, "execute_tool", "internal", from);
      span.attribute("gen_ai.operation.name", "execute_tool");
      span.attribute("gen_ai.tool.name", tool);
      span.attribute("gen_ai.tool.call.id", callId);
      span.attribute("loft.outcome", outcome);
      const isBad = outcome === "failed" || outcome === "faulted";
      span.end(nanos(to), isBad ? Exit.fail(new ToolCallFailed({})) : Exit.void);
      return;
    }
    const { model, outcome, used, from, to } = work;
    yield* Metric.update(Metric.withAttributes(callTime, { model, outcome }), to - from);
    const span = spanOf(run, `chat ${model}`, "client", from);
    const { provider, name: requested } = partsOf(model);
    span.attribute("gen_ai.operation.name", "chat");
    span.attribute("gen_ai.provider.name", provider);
    span.attribute("gen_ai.request.model", requested);
    span.attribute("gen_ai.response.finish_reasons", [outcome]);
    for (const [key, type, name] of USED) {
      const count = used?.[key] ?? 0;
      if (count > 0) {
        yield* Metric.update(Metric.withAttributes(tokens, { model, type }), count);
        span.attribute(name, count);
      }
    }
    span.end(nanos(to), outcome === "error" ? Exit.fail(new ModelCallFailed({})) : Exit.void);
  });

  const watched = (id: Thread.ThreadId, tool: Tool): Tool => ({
    ...tool,
    run: (input, call) =>
      Effect.suspend(() => {
        const run = current.get(id);
        return tool.run(input, call).pipe(
          Effect.tapDefect((defect) => Effect.logError("A tool broke", { defect })),
          Effect.onExit((exit) => {
            const outcome = Exit.isSuccess(exit)
              ? "done"
              : Cause.hasInterrupts(exit.cause)
                ? "aborted"
                : Cause.hasDies(exit.cause)
                  ? "faulted"
                  : "failed";
            return Effect.andThen(
              countCall(tool.name, outcome),
              Effect.annotateCurrentSpan({ "loft.outcome": outcome }),
            );
          }),
          Effect.withSpan("execute_tool", {
            attributes: {
              "gen_ai.operation.name": "execute_tool",
              "gen_ai.tool.name": tool.name,
              "gen_ai.tool.call.id": call.callId,
            },
          }),
          Effect.annotateLogs({ tool: tool.name, ...run?.names }),
          run === undefined ? identity : Effect.withParentSpan(run.span),
        );
      }),
  });

  const during: Measuring["Service"]["during"] = Effect.fnUntraced(function* (id, run, work) {
    return yield* Effect.suspend(() => {
      current.set(id, run);
      return Effect.ensuring(
        work,
        Effect.sync(() => {
          if (current.get(id) === run) {
            current.delete(id);
          }
        }),
      );
    });
  });

  return Measuring.of({ during, measured, watched });
});

export const MeasuringLive = Layer.effect(Measuring, makeMeasuring());
