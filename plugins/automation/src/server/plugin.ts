import { ask } from "@loft/database/Store";
import { Belongings } from "@loft/plugin/server/Belongings";
import { ProjectSplits } from "@loft/plugin/server/ProjectSplits";
import type { ListedHook } from "@loft/plugin/server/Hook";
import { Hooks } from "@loft/plugin/server/Hooks";
import { Keychain } from "@loft/plugin/server/Keychain";
import { Origins } from "@loft/plugin/server/Origins";
import { answers } from "@loft/plugin/server/Rpcs";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { AUTOMATION } from "../Automation.ts";
import { Sources } from "../contract/Sources.ts";
import { AutomationStore } from "./AutomationStore.ts";
import { AutomationStoreLive } from "./AutomationStoreLive.ts";
import { Automations, HOOK } from "./Automations.ts";
import { AutomationsLive } from "./AutomationsLive.ts";
import { Answered, handlers } from "./handlers.ts";
import { migrations, topics } from "./migrations.ts";
import { makeShown } from "./receiving.ts";
import { outcomes } from "./outcomes.ts";
import { tools } from "./tools.ts";
import { SourcesLive } from "./SourcesLive.ts";
import { waits } from "./waits.ts";

/** What people call one, and the page of the app that has it. */
const PLACE = { kindName: "Automation", page: "automations" } as const;
/** The longest body of a request, as services send them. */
const LONGEST = 1024 * 1024;

/** Runs them when they are due. */
const work = Layer.effectDiscard(Effect.flatMap(Automations, (automations) => Effect.forkScoped(automations.work)));

/** Runs them for requests. Which are proven, Loft finds out. */
const hook = Hooks.addMade(
  Effect.gen(function* () {
    const { at, list, runs } = yield* Automations;
    const shownBy = yield* makeShown();
    return {
      name: HOOK,
      longest: LONGEST,
      find: at,
      list: Effect.flatMap(list, (all) =>
        Effect.forEach(
          all.flatMap((one) => (one.trigger._tag === "Request" ? [{ ...one, trigger: one.trigger }] : [])),
          Effect.fnUntraced(function* ({ id, title, trigger, createdAt }) {
            const listed: ListedHook = {
              ...PLACE,
              id,
              name: title,
              row: id,
              shows: yield* shownBy(id, trigger),
              createdAt,
              uses: (yield* runs(id)).map(({ at: usedAt, threadId }) => ({ at: usedAt, threadId })),
            };
            return listed;
          }),
        ),
      ),
    };
  }),
);

const secrets = Keychain.addMade(
  Effect.map(Effect.all([AutomationStore, Automations]), ([store, { list }]) => ({
    sealed: { what: "Secrets of automations", columns: ["automations.hook_secret"], list: ask(store.sealed) },
    prompts: Effect.map(list, (all) =>
      all.map(({ id, title, prompt, projectId }) => ({ ...PLACE, name: title, text: prompt, row: id, projectId })),
    ),
  })),
);

/** An agent's go back to the call that made them, and a person's to when they last said so. */
const origins = Origins.addMade(
  Effect.map(AutomationStore, (store) => ({
    of: Effect.fnUntraced(function* ({ threadId, key }) {
      const which = key === undefined ? { began: threadId } : { id: key.slice(0, key.indexOf(":")) };
      const asked = yield* ask(store.askedFor(which));
      return asked?.madeIn === undefined
        ? undefined
        : asked.madeIn === null
          ? { _tag: "Person" as const, at: asked.saidAt }
          : { _tag: "Call" as const, ...asked.madeIn };
    }),
  })),
);

const belongings = Belongings.addMade(
  Effect.map(AutomationStore, (store) => ({
    one: "automation",
    several: "automations",
    of: (ids) => Effect.map(ask(store.countIn(ids)), (all) => all.map((one) => ({ ...one, zoneId: null }))),
  })),
);

/** One that writes to a thread is in the project of that, wherever it goes. All others stay. */
const splits = ProjectSplits.addMade(
  Effect.map(
    AutomationStore,
    (store) =>
      ({ to, threadIds }) =>
        ask(store.follow(threadIds, to)),
  ),
);

/** Messages that agents get without a person: at a time, when a service asks over HTTP, or for what comes into something. */
export const automationPlugin = ServerPlugin.make({
  id: AUTOMATION,
  name: "Automations",
  description:
    "Start agents at a set time, on a schedule, or when a service sends a request. Agents can schedule work themselves.",
  tables: { migrations, topics },
  gives: [Sources],
  layer: Layer.mergeAll(
    tools,
    waits,
    outcomes,
    work,
    hook,
    secrets,
    belongings,
    splits,
    origins,
    Layer.provide(answers(Answered), handlers),
  ).pipe(Layer.provideMerge(AutomationsLive), Layer.provideMerge(AutomationStoreLive), Layer.provideMerge(SourcesLive)),
});

export default automationPlugin;
