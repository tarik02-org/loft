import * as Excerpt from "@loft/utils/Excerpt";
import * as TerminalText from "@loft/utils/TerminalText";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import type { LogWanted } from "./api/ClusterApi.ts";
import { refusal } from "./api/refusal.ts";
import type { Reached } from "./Clusters.ts";
import { refOfObject } from "./object.ts";
import type { KubeObject, Ref } from "./object.ts";

/** Pods of one workload, in one answer. */
const MOST_PODS = 5;
/** Of all of them together. */
const MOST_SIGNS = 48_000;
/** A cluster sends no more than this of one, whatever the lines are like. */
const MOST_BYTES = 8 * 1024 * 1024;
const PATIENCE = Duration.seconds(30);

const PodSpec = Schema.Struct({
  spec: Schema.Struct({
    containers: Schema.Array(Schema.Struct({ name: Schema.String })),
    initContainers: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.Struct({ name: Schema.String })))),
  }),
});
const podSpecOf = Schema.decodeUnknownOption(PodSpec);

/** The container that is meant where none is named: the one that the pod says, or the first. */
export const containerOf = Effect.fnUntraced(function* (pod: KubeObject, wanted: string | undefined) {
  const spec = Option.getOrUndefined(podSpecOf(pod.raw))?.spec;
  const names = (spec?.containers ?? []).map(({ name }) => name);
  const all = [...names, ...(spec?.initContainers ?? []).map(({ name }) => name)];
  const usual = pod.head.annotations?.["kubectl.kubernetes.io/default-container"];
  const container = wanted ?? (usual !== undefined && names.includes(usual) ? usual : names[0]);
  return container === undefined || !all.includes(container)
    ? yield* refusal("Invalid", `${pod.head.name} has no container ${wanted ?? ""}. It has: ${all.join(", ")}`)
    : { container, others: all.filter((name) => name !== container) };
});

export const LogPart = Schema.Struct({
  pod: Schema.String,
  container: Schema.String,
  text: Schema.String,
  /** Set where this is only the end of what was asked for. */
  isCut: Schema.optionalKey(Schema.Literal(true)),
  /** Why there is nothing. */
  problem: Schema.optionalKey(Schema.String),
});
export type LogPart = typeof LogPart.Type;
export const Logs = Schema.Struct({
  logs: Schema.Array(LogPart),
  /** Where it was waited for some words: the line that has them. */
  found: Schema.optionalKey(Schema.NullOr(Schema.String)),
  notes: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type Logs = typeof Logs.Type;

interface Wanted extends Omit<LogWanted, "container" | "follow" | "limitBytes"> {
  readonly container: string | undefined;
  /** Goes on until a line has these words, or the time is over. */
  readonly until: { readonly words: string; readonly most: Duration.Duration } | undefined;
}

interface Reading {
  readonly ref: Ref;
  readonly container: string;
  readonly text: string;
  /** Of all that was read. */
  readonly length: number;
  readonly problem: string | undefined;
}
const shownLog = ({ ref, container, text, length, problem }: Reading) => ({
  pod: ref.name,
  container,
  text: text.trimEnd(),
  ...(length > text.length ? { isCut: true as const } : {}),
  ...(problem === undefined ? {} : { problem }),
});

/** What the pods have printed, the end of it. */
export const readLogs = Effect.fn("readLogs")(function* (
  { api }: Reached,
  pods: ReadonlyArray<KubeObject>,
  { container: wanted, until, ...asked }: Wanted,
  print: (text: string) => void,
) {
  const shown = yield* Effect.forEach(pods.slice(0, MOST_PODS), (pod) =>
    Effect.map(containerOf(pod, wanted), ({ container, others }) => ({
      ref: refOfObject(pod),
      container,
      others: wanted === undefined ? others : [],
      lines: TerminalText.make(),
      text: "",
      length: 0,
      problem: undefined as string | undefined,
    })),
  );
  const room = Math.floor(MOST_SIGNS / Math.max(1, shown.length));
  const found = yield* Deferred.make<string>();

  const take = (one: (typeof shown)[number], more: string) => {
    one.text = Excerpt.clipEnd(one.text + more, room);
    one.length += more.length;
    if (until === undefined) {
      return Effect.void;
    }
    print(more);
    const line = more.split("\n").find((each) => each.includes(until.words));
    return line === undefined ? Effect.void : Deferred.succeed(found, line);
  };
  const reading = Effect.forEach(
    shown,
    (one) =>
      api
        .log(one.ref, { ...asked, container: one.container, limitBytes: MOST_BYTES, follow: until !== undefined })
        .pipe(
          Stream.runForEach((bytes) => take(one, one.lines.push(bytes))),
          // One that has not begun has none, and the others may say enough.
          Effect.catchTag("ClusterRefusal", ({ detail }) =>
            Effect.sync(() => {
              one.problem = detail;
            }),
          ),
        ),
    { concurrency: MOST_PODS, discard: true },
  );
  yield* until === undefined
    ? Effect.timeoutOption(reading, PATIENCE)
    : reading.pipe(Effect.raceFirst(Deferred.await(found)), Effect.timeoutOption(until.most));
  yield* Effect.forEach(shown, (one) => take(one, one.lines.end()), { discard: true });

  const others = new Set(shown.flatMap((one) => one.others));
  const notes = [
    ...(pods.length > shown.length
      ? [`${pods.length - shown.length} more pods were left out. Name one to read it.`]
      : []),
    ...(others.size === 0 ? [] : [`Other containers: ${[...others].join(", ")}`]),
  ];
  return {
    logs: shown.map(shownLog),
    ...(until === undefined ? {} : { found: (yield* Deferred.isDone(found)) ? yield* Deferred.await(found) : null }),
    ...(notes.length === 0 ? {} : { notes }),
  } satisfies Logs;
});
