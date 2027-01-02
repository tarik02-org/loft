import type { PutAwayBy } from "@loft/domain/Thread";
import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { NotFound, Rejected } from "@loft/domain/error";
import { Hooks } from "@loft/plugin/server/Hooks";
import { Keychain } from "@loft/plugin/server/Keychain";
import { Projects } from "@loft/plugin/server/Projects";
import { Threads } from "@loft/plugin/server/Threads";
import { Work } from "@loft/plugin/server/Work";
import type { Standing } from "@loft/plugin/server/Standing";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as SecureRandom from "effect/crypto/SecureRandom";

import * as Domain from "../Automation.ts";
import type { AutomationId, SaveAutomation } from "../Automation.ts";
import { AutomationStore } from "./AutomationStore.ts";
import type { StoredAutomation } from "./AutomationStore.ts";
import { Automations, HOOK } from "./Automations.ts";
import { makeLooking } from "./looking.ts";
import { makePerforming } from "./performing.ts";
import { makePausing } from "./pausing.ts";
import { makeReceiving } from "./receiving.ts";
import { makeRounds } from "./rounds.ts";

const invalid = (detail: string) => new Rejected({ reason: { _tag: "Invalid" }, detail });

export const makeAutomations = Effect.fn("makeAutomations")(function* () {
  const store = yield* AutomationStore;
  const { addressOf } = yield* Hooks;
  const secrets = yield* Keychain;
  const threads = yield* Threads;
  const projects = yield* Projects;
  const { joined } = yield* Work;
  const random = yield* SecureRandom.SecureRandom;
  const atomically = yield* makeAtomically();
  const performing = yield* makePerforming();
  const pausing = yield* makePausing(performing);
  const { stir, work } = yield* makeRounds(performing, pausing);
  const at = yield* makeReceiving(performing, pausing);
  const looking = yield* makeLooking(performing, pausing);
  const scope = yield* Effect.scope;

  const shownOf = Effect.fnUntraced(function* (
    { hookKey, hasSecret, standing: _standing, missed, ...automation }: StoredAutomation,
    by: PutAwayBy | undefined,
  ): Effect.fn.Return<Domain.Automation> {
    const { trigger } = automation;
    return {
      ...automation,
      paused: automation.isOn && by !== undefined ? { by, missed: missed?.count ?? 0 } : null,
      looksAt: trigger._tag === "Comes" ? yield* looking.describe(trigger) : null,
      hook: trigger._tag === "Request" ? { ...addressOf(HOOK, hookKey), hasSecret } : null,
    };
  });

  /** One that is broken is a defect, as nobody can do anything about it here but remove it. */
  const find = Effect.fnUntraced(function* (id: AutomationId) {
    const automation = yield* Effect.catchTag(store.get(id), "RowBroken", Effect.die);
    return automation !== undefined && (yield* performing.isPlaced(automation))
      ? automation
      : yield* new Domain.AutomationGone({ id });
  });
  const get = Effect.fnUntraced(function* (id: AutomationId) {
    const found = yield* ask(find(id));
    return yield* shownOf(found, (yield* pausing.pausedAmong([found])).get(id));
  });

  /** Refuses what could never run, and answers when it does first. */
  const check = Effect.fnUntraced(function* ({
    trigger,
    destination,
    isOn,
  }: Pick<SaveAutomation, "trigger" | "destination" | "isOn">) {
    if (destination._tag === "Thread" && (yield* threads.get(destination.threadId)).parent !== null) {
      return yield* invalid("A subagent is done with its answer, so nothing can be sent to it");
    }
    const next = Domain.nextRun(trigger, yield* Clock.currentTimeMillis);
    if (isOn && next === null && trigger._tag !== "Request") {
      return yield* invalid(trigger._tag === "Once" ? "This time has passed" : "There is no such time");
    }
    return next;
  });

  /** The project it belongs to: that of its thread, the one that was said, or a new one. */
  const projectOf = Effect.fnUntraced(function* (
    { destination, projectId, zoneId, title }: SaveAutomation,
    newId?: string,
  ) {
    if (destination._tag === "Thread") {
      return (yield* threads.get(destination.threadId)).projectId;
    }
    if (projectId === null) {
      return (yield* projects.make(title, zoneId, newId)).id;
    }
    return (yield* projects.list).some(({ id }) => id === projectId)
      ? projectId
      : yield* new NotFound({ entity: "Project", id: projectId });
  });

  /**
   * What is there already of what one is about to look at, which does not count. Its source may take a while, so it is
   * asked before any transaction. Nothing for one that looks at nothing, or goes on with what it has looked at.
   */
  const thereFor = Effect.fnUntraced(function* (
    { trigger, destination, projectId, isOn }: Pick<SaveAutomation, "trigger" | "destination" | "projectId" | "isOn">,
    before?: StoredAutomation,
  ) {
    if (trigger._tag !== "Comes" || !isOn || (before?.isOn === true && Domain.looksAtSame(before.trigger, trigger))) {
      return undefined;
    }
    const place = destination._tag === "Thread" ? (yield* threads.get(destination.threadId)).projectId : projectId;
    if (place === null) {
      return yield* invalid("Choose a project: what can be looked at is what its threads may use");
    }
    return (yield* looking.look(trigger, place)).things;
  });

  const setSecret = Effect.fnUntraced(function* (id: AutomationId, { trigger, secret }: SaveAutomation) {
    if (trigger._tag !== "Request" || trigger.proof === null) {
      yield* store.setSecret(id, null);
    } else if (secret !== undefined) {
      yield* store.setSecret(id, yield* secrets.seal(id, Redacted.make(secret)));
    } else if ((yield* store.secret(id)) === null) {
      return yield* invalid("Requests cannot prove anything without a secret");
    }
    return undefined;
  });

  const list = Effect.gen(function* () {
    const there = new Set((yield* projects.list).map(({ id }) => id));
    const all = (yield* ask(store.list)).filter(({ projectId }) => there.has(projectId));
    const paused = yield* pausing.pausedAmong(all);
    return yield* Effect.forEach(all, (one) => shownOf(one, paused.get(one.id)));
  });

  const create = Effect.fn("Automations.create")(function* (
    input: SaveAutomation,
    standing: Standing,
    { by, newId }: NonNullable<Parameters<Automations["Service"]["create"]>[2]> = {},
  ) {
    const there = yield* thereFor(input);
    const id = yield* Effect.gen(function* () {
      const mine = by === undefined ? undefined : yield* store.madeIn(by);
      if (mine !== undefined) {
        return mine;
      }
      const nextAt = yield* check(input);
      const made = { ...input, projectId: yield* projectOf(input), nextAt, standing };
      const created = yield* store.add(made, by, newId);
      yield* setSecret(created, input);
      yield* there === undefined ? Effect.void : looking.begin(created, there);
      return created;
    }).pipe(atomically, orDieAway);
    yield* stir;
    return yield* Effect.catchTag(get(id), "AutomationGone", Effect.die);
  });

  const save = Effect.fn("Automations.save")(function* (
    id: AutomationId,
    input: SaveAutomation,
    standing: Standing,
    newId?: string,
  ) {
    const there = yield* thereFor(input, yield* ask(find(id)));
    yield* Effect.gen(function* () {
      yield* store.lock(id);
      const before = yield* find(id);
      const next = yield* check(input);
      // One whose times are the same goes on with the next of them.
      const nextAt =
        before.nextAt !== null && Domain.isSameTrigger(before.trigger, input.trigger) ? before.nextAt : next;
      // It does not go because a person looked at it and saved something else.
      const both = yield* joined([before.standing, standing]);
      const projectId = yield* projectOf(input, newId);
      yield* store.change(id, { ...input, projectId, nextAt, standing: both });
      yield* setSecret(id, input);
      yield* there === undefined ? Effect.void : looking.begin(id, there);
      // What was wrong with requests may be mended now.
      yield* store.forgetRefused(id);
    }).pipe(atomically, orDieAway);
    yield* stir;
    return yield* get(id);
  });

  const turn = Effect.fn("Automations.turn")(function* (id: AutomationId, isOn: boolean) {
    const known = yield* ask(find(id));
    const there = yield* thereFor({ ...known, isOn }, known);
    yield* Effect.gen(function* () {
      yield* store.lock(id);
      const before = yield* find(id);
      if (before.isOn !== isOn) {
        yield* store.turn(id, isOn, yield* check({ ...before, isOn }));
        yield* there === undefined ? Effect.void : looking.begin(id, there);
      }
    }).pipe(atomically, orDieAway);
    yield* stir;
    return yield* get(id);
  });

  const remove = Effect.fnUntraced(function* (id: AutomationId) {
    return yield* ask(store.remove(id));
  });

  const standingOf = Effect.fn("Automations.standingOf")((id: AutomationId) =>
    Effect.map(ask(Effect.catchTag(store.get(id), "RowBroken", Effect.die)), (found) => found?.standing ?? null),
  );

  const runNow = Effect.fn("Automations.runNow")(function* (id: AutomationId, newId?: string) {
    const key = `now:${newId ?? (yield* random.uuidV4())}`;
    return yield* Effect.gen(function* () {
      // One at a time, so that what was sent twice at once runs once.
      yield* store.lock(id);
      const automation = yield* find(id);
      return (yield* store.run(id, key)) ?? (yield* performing.perform(automation, key, { text: automation.prompt }));
    }).pipe(atomically, orDieAway);
  });

  const runs = Effect.fnUntraced(function* (id: AutomationId) {
    return yield* ask(store.runs(id));
  });

  const count = looking.count;

  const workInAutomations = Effect.scoped(
    Effect.andThen(
      Effect.forkScoped(pausing.work(stir)),
      work((done) => ("automation" in done ? Effect.forkIn(looking.take(done), scope) : Effect.void)),
    ),
  );

  return Automations.of({
    list,
    create,
    save,
    turn,
    remove,
    standingOf,
    runNow,
    runs,
    count,
    work: workInAutomations,
    at,
  });
});

export const AutomationsLive = Layer.effect(Automations, makeAutomations());
