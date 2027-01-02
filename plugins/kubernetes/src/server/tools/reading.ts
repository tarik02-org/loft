import * as PluginTool from "@loft/plugin/server/PluginTool";
import * as JsonText from "@loft/utils/JsonText";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { diagnose, diagnoseOne, Diagnosis } from "../diagnosing.ts";
import { eventsOf, Happening } from "../events.ts";
import { kindMeant, meant } from "../finding.ts";
import { Logs, readLogs } from "../logs.ts";
import { JsonObject, nameOf } from "../object.ts";
import { fullNameOf } from "../api/discovery.ts";
import { podsOf } from "../pods.ts";
import { CLUSTER, fromCluster, KIND, One } from "./kit.ts";
import type { Kit } from "./kit.ts";

const USUAL_ROWS = 100;
const MOST_ROWS = 500;
const MOST_EVENTS = 100;
const USUAL_LINES = 200;
const MOST_LINES = 5000;
const USUAL_WAIT = 120;
const MOST_WAIT = 1800;

const between = (minimum: number, maximum: number) => Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const Namespace = Schema.optionalKey(Schema.NonEmptyString.annotate({ description: "Without one, all." }));

const Listed = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      namespace: Schema.optionalKey(Schema.String),
      /** As `kubectl get` has them, by their names there. */
      columns: Schema.Record(Schema.String, Schema.Json),
    }),
  ),
  page: Schema.optionalKey(Schema.String),
  /** How many come after these. */
  remaining: Schema.optionalKey(Schema.Finite),
});

const listedAs = ({ items, page, remaining }: typeof Listed.Type): string => {
  const [first] = items;
  if (first === undefined) {
    return "[Nothing is there]";
  }
  const columns = Object.keys(first.columns);
  const hasNamespaces = items.some(({ namespace }) => namespace !== undefined);
  const row = (namespace: string | undefined, name: string, cells: ReadonlyArray<Schema.Json | undefined>) =>
    [
      ...(hasNamespaces ? [namespace ?? "-"] : []),
      name,
      ...cells.map((cell) =>
        cell === null || cell === undefined ? "-" : typeof cell === "string" ? cell : JsonText.of(cell),
      ),
    ].join("  ");
  return [
    row(
      "NAMESPACE",
      "NAME",
      columns.map((column) => column.toUpperCase()),
    ),
    ...items.map((item) =>
      row(
        item.namespace,
        item.name,
        columns.map((column) => item.columns[column]),
      ),
    ),
    ...(page === undefined
      ? []
      : [`[There are ${remaining ?? ""} more. Go on with \`page\`: ${page}]`.replace("  ", " ")]),
  ].join("\n");
};

const logsAs = ({ logs, found, notes = [] }: Logs): string =>
  [
    ...logs.map(({ pod, container, text, isCut, problem }) =>
      [
        `--- ${pod}/${container}${isCut === true ? " (only the end)" : ""}`,
        text === "" ? `[${problem ?? "It has printed nothing"}]` : text,
        ...(text !== "" && problem !== undefined ? [`[${problem}]`] : []),
      ].join("\n"),
    ),
    ...(found === undefined ? [] : [found === null ? "[No line had these words in time]" : `[Found: ${found}]`]),
    ...notes.map((note) => `[${note}]`),
  ].join("\n");

/** What agents do that changes nothing. */
export const makeReadingTools = ({ here, on }: Kit) => [
  PluginTool.make({
    name: "clusters",
    category: "read",
    description: "The Kubernetes clusters that you can work on, and what each is for.",
    input: Schema.Struct({}),
    output: Schema.Struct({ clusters: Schema.Array(Schema.Struct({ cluster: Schema.String, about: Schema.String })) }),
    run: () =>
      Effect.map(here, (all) => ({ value: { clusters: all.map(({ name, about }) => ({ cluster: name, about })) } })),
  }),
  PluginTool.make({
    name: "diagnose",
    category: "read",
    description:
      "What is wrong in a cluster, a namespace or with one resource, and why: pods that crash or aren't scheduled, whatever isn't ready, each with the chain up to its HelmRelease or Kustomization and its source. Begin with it.",
    input: Schema.Struct({
      cluster: CLUSTER,
      namespace: Namespace,
      kind: Schema.optionalKey(KIND),
      name: Schema.optionalKey(Schema.NonEmptyString.annotate({ description: "With `kind`: this one alone." })),
    }),
    output: Diagnosis,
    run: ({ cluster, namespace, kind, name }) =>
      on(
        cluster,
        Effect.fnUntraced(function* (reached) {
          const value =
            kind === undefined || name === undefined
              ? yield* diagnose(reached, namespace)
              : yield* diagnoseOne(reached, yield* meant(reached, { kind, name, namespace }));
          return fromCluster(`What ${cluster} says`, value);
        }),
      ),
  }),
  PluginTool.make({
    name: "list",
    category: "read",
    description: "Lists resources of any kind, custom ones too, with the columns of `kubectl get`.",
    input: Schema.Struct({
      cluster: CLUSTER,
      kind: KIND,
      namespace: Namespace,
      labels: Schema.optionalKey(Schema.String.annotate({ description: "`app=web,tier!=cache`" })),
      fields: Schema.optionalKey(Schema.String.annotate({ description: "`spec.nodeName=mars`" })),
      limit: Schema.optionalKey(
        between(1, MOST_ROWS).annotate({ description: `${USUAL_ROWS}, at most ${MOST_ROWS}.` }),
      ),
      page: Schema.optionalKey(Schema.String.annotate({ description: "To go on, as an answer before said." })),
    }),
    output: Listed,
    run: ({ cluster, kind: word, namespace, labels, fields, limit = USUAL_ROWS, page }) =>
      on(
        cluster,
        Effect.fnUntraced(function* (reached) {
          const kind = yield* kindMeant(reached, word);
          const within = kind.isNamespaced ? namespace : undefined;
          const found = yield* reached.api.table({ kind, namespace: within, labels, fields, limit, page });
          const value = {
            items: found.rows.map(({ cells, object: { metadata } }) => ({
              name: metadata.name,
              ...(metadata.namespace === undefined ? {} : { namespace: metadata.namespace }),
              columns: Object.fromEntries(
                found.columns.flatMap((column, at) =>
                  // Those with a priority are for `-o wide`.
                  (column.priority ?? 0) > 0 || column.name === "Name" ? [] : [[column.name, cells[at] ?? null]],
                ),
              ),
            })),
            ...(found.page === undefined ? {} : { page: found.page }),
            ...(found.remaining === undefined ? {} : { remaining: found.remaining }),
          };
          return fromCluster(`${kind.plural} of ${cluster}`, value, listedAs(value));
        }),
      ),
  }),
  PluginTool.make({
    name: "get",
    category: "read",
    description:
      "Reads a resource of any kind. Of a Secret only the names of its keys are shown, and `managedFields` are left out.",
    input: Schema.Struct(One),
    output: JsonObject,
    run: ({ cluster, ...one }) =>
      on(
        cluster,
        Effect.fnUntraced(function* (reached) {
          const ref = yield* meant(reached, one);
          const { raw } = yield* reached.api.get(ref);
          return fromCluster(`${nameOf(ref)} in ${cluster}`, raw);
        }),
      ),
  }),
  PluginTool.make({
    name: "logs",
    category: "read",
    description:
      "Reads the logs of a pod, or of the pods of what makes them, those in trouble first. With `until` it waits until a line has these words.",
    input: Schema.Struct({
      ...One,
      container: Schema.optionalKey(Schema.NonEmptyString),
      previous: Schema.optionalKey(
        Schema.Boolean.annotate({ description: "Of the container before it was restarted last." }),
      ),
      lines: Schema.optionalKey(
        between(0, MOST_LINES).annotate({ description: `The last ones: ${USUAL_LINES}, at most ${MOST_LINES}.` }),
      ),
      sinceMinutes: Schema.optionalKey(between(1, 60 * 24 * 30)),
      until: Schema.optionalKey(Schema.NonEmptyString),
      seconds: Schema.optionalKey(
        between(1, MOST_WAIT).annotate({
          description: `How long to wait with \`until\`: ${USUAL_WAIT}, at most ${MOST_WAIT}.`,
        }),
      ),
    }),
    output: Logs,
    leavable: true,
    run: (
      {
        cluster,
        kind,
        name,
        namespace,
        container,
        previous = false,
        lines = USUAL_LINES,
        sinceMinutes,
        until,
        seconds = USUAL_WAIT,
      },
      call,
    ) =>
      on(
        cluster,
        Effect.fnUntraced(function* (reached) {
          const ref = yield* meant(reached, { kind, name, namespace });
          const pods = yield* podsOf(reached, yield* reached.api.get(ref));
          const value = yield* readLogs(
            reached,
            pods,
            {
              container,
              previous,
              tailLines: lines,
              ...(sinceMinutes === undefined ? {} : { sinceSeconds: sinceMinutes * 60 }),
              until: until === undefined ? undefined : { words: until, most: Duration.seconds(seconds) },
            },
            (text) => {
              call.output(text);
            },
          );
          return fromCluster(
            `What ${nameOf(ref)} in ${cluster} printed`,
            value,
            pods.length === 0 ? "[It has no pods now]" : logsAs(value),
          );
        }),
      ),
  }),
  PluginTool.make({
    name: "events",
    category: "read",
    description:
      "What happened lately in a cluster, or to one resource, the newest first. A cluster keeps it for about an hour.",
    input: Schema.Struct({
      cluster: CLUSTER,
      namespace: Namespace,
      kind: Schema.optionalKey(KIND),
      name: Schema.optionalKey(Schema.NonEmptyString.annotate({ description: "With `kind`: of this one alone." })),
      warnings: Schema.optionalKey(Schema.Boolean.annotate({ description: "Only what went wrong." })),
    }),
    output: Schema.Struct({ events: Schema.Array(Happening), leftOut: Schema.optionalKey(Schema.Finite) }),
    run: ({ cluster, namespace, kind: word, name, warnings = false }) =>
      on(
        cluster,
        Effect.fnUntraced(function* (reached) {
          const kind = yield* kindMeant(reached, "events");
          const of = word === undefined || name === undefined ? undefined : yield* kindMeant(reached, word);
          const { events, isCut } = yield* eventsOf(reached.api, {
            kind,
            namespace,
            about: of === undefined || name === undefined ? undefined : { kind: of.kind, name },
            isTrouble: warnings,
          });
          const shown = events.slice(0, MOST_EVENTS);
          const leftOut = events.length - shown.length;
          const text = [
            ...shown.map(
              ({ at, type, reason, about, message, count }) =>
                `${at}  ${type}  ${reason}  ${about}  ${message}${count > 1 ? ` (${count} times)` : ""}`,
            ),
            ...(leftOut > 0 || isCut ? [`[${leftOut} older ones${isCut ? " and more" : ""} were left out]`] : []),
          ];
          return fromCluster(
            `Events of ${of === undefined ? cluster : `${fullNameOf(of)} ${name} in ${cluster}`}`,
            { events: shown, ...(leftOut > 0 ? { leftOut } : {}) },
            text.join("\n") || "[Nothing happened lately]",
          );
        }),
      ),
  }),
];
