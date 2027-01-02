import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { MadeLevelId } from "@loft/domain/LevelId";
import { Work } from "@loft/plugin/server/Work";
import { keepLooking } from "@loft/utils/keepLooking";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";

import { CHAT, serviceOf, settingsOf } from "../contract/Chat.ts";
import type { ChatConnection } from "../contract/Connections.ts";
import { makeBringing, viaOf } from "./bringing.ts";
import { ChatStore } from "./ChatStore.ts";
import type { Bundle } from "./store/bundles.ts";
import type { Deciding } from "./deciding.ts";
import { HAND_ON_TOOL } from "./handing.ts";
import { bundleOf } from "./notes.ts";
import { makeOpenTies } from "./openTies.ts";
import { makePlacing } from "./placing.ts";
import { threadAt } from "./store/ties.ts";
import { makeWaited } from "./waited.ts";

/**
 * The level of what nobody has said to the agent, which is only to be answered: one that Loft has made where bundles were
 * read before there were levels. Anywhere else there is none by this ID, and so it is the least, Read.
 */
export const ANSWERS = MadeLevelId.make("a5e70000-0000-4000-8000-000000000001");
const LOOK_AGAIN = 60_000;
const AFTER_FAILURE = "5 seconds";
/** A service that does not say it for so long has nothing that somebody waits for. */
const MOST_TRIES = 30;

interface BundlingOptions {
  readonly connections: Effect.Effect<ReadonlyArray<ChatConnection>>;
  readonly deciding: Deciding;
  readonly tell: Effect.Effect<void>;
}

/**
 * Brings what is said in channels to agents, together and every so often. Each bundle is of one channel, so that what is
 * said in one has the agent write nowhere else, and one turn. Nobody in it has asked for anything: it is read as quoted
 * words, and the agent goes no further because of it than to look, to answer, and to ask whether to hand a message on.
 */
export const makeBundling = Effect.fn("makeBundling")(function* ({ connections, deciding, tell }: BundlingOptions) {
  const store = yield* ChatStore;
  const work = yield* Work;
  const atomically = yield* makeAtomically();
  const { endOf, marked, quotesOf } = yield* makeBringing();
  const placing = yield* makePlacing();
  const { wholeTieAt, threadOf } = yield* makeOpenTies();
  const { waitedIn } = yield* makeWaited();
  const stirred = yield* Queue.sliding<void>(1);

  const bring = Effect.fnUntraced(function* (connection: ChatConnection, bundle: Bundle) {
    const { id, adapter, serviceName, linkTo } = connection;
    const { place } = bundle;
    const channel = threadAt(place);
    const { settled, called } = yield* deciding.channelRules(connection, channel);
    const drop = Effect.asVoid(ask(store.bundles.end(id, bundle)));
    // The person may have said something else since it began, or have taken their account back.
    if (
      (yield* ask(store.owners.of(id))) === undefined ||
      typeof settled.hears.value !== "object" ||
      !adapter.descriptor.capabilities.has("history")
    ) {
      return yield* drop;
    }
    const tied = yield* wholeTieAt(id, place, settled.goesTo.value);
    const chosen = yield* threadOf(id, place, settled.goesTo.value);
    const { last, said, isCut } = yield* waitedIn(connection, bundle);
    // What was said around a message to the bot may have gone in with that.
    const told =
      chosen === null || said.length === 0
        ? new Set<string>()
        : yield* ask(
            store.marks.toldIn(
              { connectionId: id, channel: place, threadId: chosen },
              said.map((one) => one.id),
            ),
          );
    const fresh = said.filter((one) => !told.has(one.id));
    const before = yield* quotesOf(connection, fresh, { isCut });
    const first = fresh.at(-1);
    if (last === undefined || first === undefined || before.length === 0) {
      return yield* drop;
    }
    const from = tied === undefined && chosen !== null ? yield* endOf(chosen) : null;
    return yield* Effect.gen(function* () {
      if (!(yield* store.bundles.end(id, bundle))) {
        return;
      }
      const spot = yield* placing.spotFor(connection, place, { tied, threadId: chosen, decided: { settled, called } });
      const { id: tie, name, projectId, threadId: there } = spot;
      const url = linkTo(channel, first.id);
      const { before: quoted, attachmentIds } = yield* marked(tie, before, []);
      const asking = {
        ...bundleOf(
          { name, called: called.name },
          {
            count: before.length,
            isAll: before[0]?.isCutAbove !== true,
            hasReports: settled.reportsTo.value !== null,
            hasFiles: fresh.some(({ attachments }) => attachments.length > 0),
          },
        ),
        before: quoted,
        attachmentIds,
        via: { name: viaOf(serviceName, called.name), ...(url === null ? {} : { url }), place: name },
        place: { key: tie, name: called.name },
        standing: yield* work.standingFor({
          who: { service: serviceOf(id), place: connection.name, id: channel.id, name: called.name },
          levels: [ANSWERS],
          limitsAt: settingsOf(id),
          // What takes work goes to a thread of its own, once the owner agrees.
          asks: [`${CHAT}/${HAND_ON_TOOL}`],
          projectId,
        }),
      };
      const threadId =
        there ?? (yield* work.begin({ title: called.name, place: { projectId }, model: null, effort: null, asking }));
      yield* there === null ? Effect.void : work.send(threadId, `bundle:${tie}:${first.id}`, asking);
      yield* store.talks.add(threadId, from);
      yield* placing.tie(spot, { threadId, channel: place }, last);
      yield* store.ties.readUpTo(tie, last);
    }).pipe(atomically, orDieAway, Effect.andThen(tell));
  });

  const bringOne = (connection: ChatConnection, bundle: Bundle) => {
    const later = (what: object) =>
      Effect.andThen(
        Effect.logWarning("What a channel said was not brought to its agent", { table: "bundles", ...what }),
        bundle.tries < MOST_TRIES
          ? ask(store.bundles.later(bundle.connectionId, bundle.place))
          : Effect.asVoid(ask(store.bundles.end(bundle.connectionId, bundle))),
      );
    return bring(connection, bundle).pipe(
      Effect.catchTag(["ChatError", "NotFound", "Rejected"], (error) => later({ error })),
      Effect.catchDefect((defect) => later({ defect })),
    );
  };

  const round = Effect.gen(function* () {
    const all = yield* connections;
    for (const bundle of yield* ask(store.bundles.due)) {
      const connection = all.find(({ id }) => id === bundle.connectionId);
      yield* connection === undefined ? Effect.void : bringOne(connection, bundle);
    }
    const next = (yield* ask(store.bundles.nextAt)) ?? Infinity;
    return 1 + Math.min(LOOK_AGAIN, Math.max(0, next - (yield* Clock.currentTimeMillis)));
  });

  return {
    stir: Effect.asVoid(Queue.offer(stirred, undefined)),
    work: keepLooking({
      round,
      news: Queue.take(stirred),
      broken: "What channels said was not looked for",
      afterBroken: AFTER_FAILURE,
    }),
  };
});
