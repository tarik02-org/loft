import { ask } from "@loft/database/Store";
import { TokenId } from "@loft/domain/Auth";
import type { PluginId } from "@loft/domain/Plugin";
import { chainOf } from "@loft/domain/Permission";
import { heardIn } from "@loft/domain/Policy";
import type { ProjectId } from "@loft/domain/Project";
import { wakeLimitsIn } from "@loft/domain/Settings";
import type { ThreadId } from "@loft/domain/Thread";
import { calledOf, placeOf, whoKey } from "@loft/domain/Who";
import { Rejected } from "@loft/domain/error";
import type { Asking, Work as WorkOfPlugins } from "@loft/plugin/server/Work";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { neverIn } from "../access/neverSaid.ts";
import { SaidByHand } from "../access/SaidByHand.ts";
import { Equipment } from "../equipment/Equipment.ts";
import { pathsOf } from "../files/attachmentPaths.ts";
import { Attachments } from "../files/Attachments.ts";
import { joined } from "../history/Mark.ts";
import { ThreadInbox } from "../history/ThreadInbox.ts";
import { Projects } from "../projects/Projects.ts";
import { Threads } from "../threads/Threads.ts";
import { markOf, standingOf } from "./standing.ts";
import { makeUsualModel } from "./usualModel.ts";
import type { Asked } from "./waking.ts";

/** Nothing is left of a thread that is one too many. */
class TooOften extends Schema.TaggedError<TooOften>()("TooOften", {}) {}

const messageOf = (plugin: PluginId, { standing, attachmentIds = [], place, ...said }: Asking) =>
  Effect.map(markOf(standing), (ceiling) => ({
    ...said,
    ...(place === undefined ? {} : { place: { ...place, plugin } }),
    attachmentIds,
    ceiling,
  }));

const notStored =
  (name: string) =>
  ({ message }: { readonly message: string }) =>
    new Rejected({ reason: { _tag: "Unavailable" }, detail: `Couldn't store ${name}: ${message}` });

export const makePluginWork = Effect.fn("makePluginWork")(function* (asked: Asked) {
  const attachments = yield* Attachments;
  const byHand = yield* SaidByHand;
  const equipment = yield* Equipment;
  const inbox = yield* ThreadInbox;
  const projects = yield* Projects;
  const threads = yield* Threads;
  const usualModel = yield* makeUsualModel();

  /** Only what is hard counts: that the level of a project asks first is about what its agents do there. */
  const asksForReports = Effect.fn("Work.asksForReports")(function* (id: ProjectId) {
    const { own, parents } = yield* projects.equipped(id);
    const said = heardIn(chainOf({ kind: "thread.start", target: own.name }), yield* projects.saidIn(id), {
      nearer: [neverIn(yield* byHand.list, { own, parents })],
    });
    return said?.word === "never"
      ? yield* new Rejected({
          reason: { _tag: "Invalid" },
          detail: `The person never lets a thread be started in ${own.name}.`,
        })
      : said?.word === "always";
  });

  /** As a plugin has it. */
  return (plugin: PluginId) => {
    const keyOf = (key: string) => `${plugin}:${key}`;
    return {
      begin: Effect.fn("Work.begin")(function* ({ title, asking, model, option, effort, level, place, isQuiet }) {
        const message = yield* messageOf(plugin, asking);
        const choice =
          model === null
            ? yield* usualModel("projectId" in place ? place.projectId : place.parentId, option)
            : { model, effort };
        return yield* asked(
          Effect.map(
            threads.start("automation", {
              place,
              ...choice,
              ...(level === undefined ? {} : { level }),
              message,
              isQuiet,
              title,
            }),
            ({ id }) => id,
          ),
        );
      }),
      send: Effect.fn("Work.send")(function* (id, key, asking) {
        const message = yield* messageOf(plugin, asking);
        yield* asked(Effect.as(threads.enqueue(id, { source: "automation", key: keyOf(key), ...message }), id));
      }),
      report: Effect.fn("Work.report")(function* ({ projectId, title, reported }) {
        yield* asksForReports(projectId);
        const { settings } = yield* projects.equipped(projectId);
        const { perHour: most } = wakeLimitsIn(settings);
        const choice = yield* usualModel(projectId);
        return yield* asked(
          Effect.flatMap(
            threads.start("report", { place: { projectId }, title, ...choice, most, message: reported }),
            (thread): Effect.Effect<ThreadId, TooOften> =>
              thread === "tooOften" ? Effect.fail(new TooOften({})) : Effect.succeed(thread.id),
          ),
        ).pipe(Effect.catchTag("TooOften", () => Effect.succeed("tooOften" as const)));
      }),
      reportMore: Effect.fn("Work.reportMore")(function* (id, key, reported) {
        yield* asked(Effect.as(threads.enqueue(id, { source: "report", key: keyOf(key), ...reported }), id));
      }),
      asksForReports,
      reword: (id, key, text) => threads.change(id, keyOf(key), text),
      withdraw: (id, key) => threads.change(id, keyOf(key), undefined),
      waiting: (id, keyStart) => ask(inbox.countWaiting(id, keyOf(keyStart))),
      unread: (id, keys) => ask(inbox.countUnread(id, keys.map(keyOf))),
      keep: Effect.fn("Work.keep")(function* ({ bytes, ...file }) {
        const { id } = yield* attachments
          .add({ ...file, content: Stream.make(bytes) }, null)
          .pipe(Effect.catchTag(["FileTooLarge", "BlobProblem"], notStored(file.name)));
        return id;
      }),
      put: Effect.fn("Work.put")(function* (call, { bytes, ...file }) {
        const { projectId } = yield* threads.meta(call.threadId);
        const { id } = yield* attachments
          .add({ ...file, content: Stream.make(bytes) }, projectId, call)
          .pipe(Effect.catchTag(["FileTooLarge", "BlobProblem"], notStored(file.name)));
        return pathsOf(yield* attachments.list(projectId)).get(id) ?? file.name;
      }),
      environmentsFor: Effect.fn("Work.environmentsFor")(function* (id) {
        const { environmentIds } = yield* Effect.orDie(projects.get(id));
        const temporary = new Set(
          (yield* equipment.list).filter(({ isTemporary }) => isTemporary).map(({ place }) => place.row),
        );
        return environmentIds.filter((one) => !temporary.has(one));
      }),
      standingFor: ({ who: { service, place, id, ...names }, levels, limitsAt, asks, projectId }) => {
        const who = { service, place, id };
        return standingOf(
          levels.map((level) => ({
            id: TokenId.make(`person:${whoKey(who)}`),
            name: `${calledOf({ ...who, ...names })} (${placeOf({ ...who, ...names })})`,
            person: {
              who: { ...who, ...names },
              limits: [{ level, reach: { _tag: "Projects", projectIds: [projectId] } }],
              limitsAt,
              ...(asks === undefined ? {} : { asks }),
            },
          })),
        );
      },
      joined: (all) => Effect.flatMap(Effect.forEach(all, markOf), (marks) => standingOf(joined(marks))),
    } satisfies Partial<WorkOfPlugins["Service"]>;
  };
});
