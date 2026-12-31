import type { PluginId } from "@loft/domain/Plugin";
import { isSameAction } from "@loft/domain/Request";
import type { ThreadId } from "@loft/domain/Thread";
import type { Approver } from "@loft/plugin/server/Approvers";
import type { OriginsOfPlugin } from "@loft/plugin/server/Origins";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Catalog } from "../catalog/Catalog.ts";
import { Approving } from "./Approving.ts";
import { Projects } from "../projects/Projects.ts";
import { Threads } from "../threads/Threads.ts";
import { Requests } from "./Requests.ts";
import { standingIn } from "./standing.ts";
import { makeStepsBack } from "./stepsBack.ts";

const LONGEST = "10 seconds";
const NOBODY = "nobody";
const ASK = { _tag: "Ask" } as const;

/** While something is there: what a plugin adds goes with it. */
const putIn = <Key, Thing>(all: Map<Key, Thing>, key: Key, thing: Thing) =>
  Effect.asVoid(
    Effect.acquireRelease(
      Effect.sync(() => all.set(key, thing)),
      () => Effect.sync(() => all.delete(key)),
    ),
  );

export const makeApproving = Effect.fn("makeApproving")(function* () {
  const catalog = yield* Catalog;
  const requests = yield* Requests;
  const projects = yield* Projects;
  const threads = yield* Threads;
  const approvers = new Map<PluginId, Approver>();
  const origins = new Map<string, OriginsOfPlugin>();

  const stepsBack = yield* makeStepsBack(
    Effect.fnUntraced(function* (threadId, key) {
      if (key !== null) {
        const end = key.indexOf(":");
        return yield* origins.get(key.slice(0, end))?.of({ threadId, key: key.slice(end + 1) }) ?? Effect.undefined;
      }
      for (const { of } of origins.values()) {
        const origin = yield* of({ threadId, key: undefined });
        if (origin !== undefined) {
          return origin;
        }
      }
      return undefined;
    }),
  );

  /** What the person has written for approvers, where a thread is and where its work was begun. */
  const standingFor = Effect.fnUntraced(function* (id: ThreadId) {
    const projectIds = new Set((yield* threads.workFrom(id)).map(({ projectId }) => projectId));
    const places = yield* Effect.forEach(projectIds, (projectId) => projects.equipped(projectId));
    return standingIn(places.map(({ settings }) => settings.approverInstructions));
  }, Effect.orDie);

  return Approving.of({
    register: (plugin, approver) => putIn(approvers, plugin, approver),
    registerOrigins: (plugin, one) => putIn(origins, plugin, one),
    titleOf: (plugin) => approvers.get(plugin)?.title,
    decide: Effect.fn("Approving.decide")(function* (one) {
      const { approver: chosen } = yield* catalog.settings;
      const found = [...approvers].find(([plugin]) => chosen === undefined || plugin === chosen);
      if (chosen === NOBODY || found === undefined) {
        return undefined;
      }
      const [plugin, { title, decide }] = found;
      const back = yield* stepsBack(one.threadId);
      if (back === undefined) {
        return undefined;
      }
      const before = (yield* requests.declined(one.threadId)).findLast(({ action }) =>
        isSameAction(action, one.action),
      );
      // A no stands until they have said something else since, whatever a model would make of what they said before.
      if (before !== undefined && !back.hasSaidSince(before.answeredAt)) {
        yield* Effect.logInfo("The approver is not asked: the person has declined the same, and said nothing since", {
          threadId: one.threadId,
          target: one.action.target,
        });
        return undefined;
      }
      const open = yield* requests.openInWork(one.threadId);
      const asked = open.findLast(({ action, isLeft }) => isLeft && isSameAction(action, one.action));
      // That nobody has answered is neither a yes nor a no, and is no reason to ask a model until it says something else.
      if (asked !== undefined && !back.hasSaidSince(asked.createdAt)) {
        return undefined;
      }
      const unanswered = open.map(({ action, about }) => (about === null ? { action } : { action, about }));
      const standing = yield* standingFor(one.threadId);
      const steps = [...standing.map(({ word }) => word), ...back.steps];
      const said = yield* Effect.suspend(() => decide({ ...one, steps, unanswered })).pipe(
        Effect.timeoutOrElse({
          duration: LONGEST,
          orElse: () => Effect.as(Effect.logWarning("An approver took too long", { plugin }), ASK),
        }),
        Effect.catchDefect((defect) => Effect.as(Effect.logError("An approver broke", { plugin, defect }), ASK)),
      );
      if (said._tag === "Ask") {
        return { name: title, approval: said, by: undefined, standing: undefined };
      }
      const set = standing[said.by];
      const index = said.by - standing.length;
      const isGood =
        said._tag === "Refuse"
          ? set !== undefined || back.canRefuseBy(index, one.action)
          : (set?.givesLeave ?? back.canGoBy(index, one.action));
      if (!isGood) {
        yield* Effect.logInfo("The person is asked: what the approver goes by is no word of theirs that counts here", {
          threadId: one.threadId,
          target: one.action.target,
          decision: said._tag,
        });
      }
      return {
        name: title,
        approval: isGood ? said : ASK,
        by: isGood && set === undefined ? back.placeOf(index) : undefined,
        standing: isGood ? set?.source : undefined,
      };
    }),
  });
});

export const ApprovingLive = Layer.effect(Approving, makeApproving());
