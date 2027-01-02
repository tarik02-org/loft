import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import type { LogWanted } from "./api/ClusterApi.ts";
import { maybe } from "./api/maybe.ts";
import { refusal } from "./api/refusal.ts";
import type { Reached } from "./Clusters.ts";
import { refOfObject } from "./object.ts";
import type { KubeObject, Ref } from "./object.ts";
import { makePrinted } from "./printed.ts";
import type { Printed } from "./printed.ts";

/** Pods of one workload, in one answer. */
const MOST_PODS = 5;
/** Of all of them together. */
const MOST_SIGNS = 48_000;
/** A cluster sends no more than this of one, whatever the lines are like. */
const MOST_BYTES = 8 * 1024 * 1024;
const PATIENCE = Duration.seconds(30);

const Containers = Schema.Array(Schema.Struct({ name: Schema.String }));
const PodSpec = Schema.Struct({ spec: Schema.Struct({ containers: Containers, initContainers: maybe(Containers) }) });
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
  readonly printed: Printed;
  /** Why there is nothing, or no more. */
  readonly problem: string | undefined;
}
const partOf = ({ ref, container, printed, problem }: Reading): LogPart => {
  const { text, length } = printed.read();
  return {
    pod: ref.name,
    container,
    text: text.trimEnd(),
    ...(length > text.length ? { isCut: true } : {}),
    ...(problem === undefined ? {} : { problem }),
  };
};

/** What the pods have printed, the end of it. */
export const readLogs = Effect.fn("readLogs")(function* (
  { api }: Reached,
  pods: ReadonlyArray<KubeObject>,
  { container: wanted, until, ...asked }: Wanted,
  print: (text: string) => void,
) {
  const shown = yield* Effect.forEach(pods.slice(0, MOST_PODS), (pod) =>
    Effect.map(containerOf(pod, wanted), (found) => ({ ref: refOfObject(pod), ...found })),
  );
  const room = Math.floor(MOST_SIGNS / Math.max(1, shown.length));
  const found = yield* Deferred.make<string>();
  const lookIn = (lines: string) => {
    const line = until && lines.split("\n").find((each) => each.includes(until.words));
    return line === undefined ? Effect.void : Deferred.succeed(found, line);
  };

  const logs = yield* Effect.forEach(
    shown,
    Effect.fnUntraced(function* ({ ref, container }) {
      const printed = makePrinted(room, until === undefined ? undefined : print);
      const options = { ...asked, container, limitBytes: MOST_BYTES, follow: until !== undefined };
      const problem = yield* Stream.runForEach(api.log(ref, options), (bytes) => lookIn(printed.push(bytes))).pipe(
        Effect.as(undefined),
        // One that has not begun has none, and the others may say enough.
        Effect.catchTag("ClusterRefusal", ({ detail }) => Effect.succeed(detail)),
        Effect.raceFirst(Effect.as(Deferred.await(found), undefined)),
        Effect.timeoutOrElse({ duration: until?.most ?? PATIENCE, orElse: () => Effect.undefined }),
      );
      yield* lookIn(printed.end());
      return partOf({ ref, container, printed, problem });
    }),
    { concurrency: MOST_PODS },
  );

  const others = new Set(wanted === undefined ? shown.flatMap((one) => one.others) : []);
  const notes = [
    ...(pods.length > shown.length
      ? [`${pods.length - shown.length} more pods were left out. Name one to read it.`]
      : []),
    ...(others.size === 0 ? [] : [`Other containers: ${[...others].join(", ")}`]),
  ];
  return {
    logs,
    ...(until === undefined ? {} : { found: (yield* Deferred.isDone(found)) ? yield* Deferred.await(found) : null }),
    ...(notes.length === 0 ? {} : { notes }),
  } satisfies Logs;
});
