import * as PgClient from "@effect/sql-pg/PgClient";
import { Change, ChangedRows, PluginTopic, Topic } from "@loft/domain/Change";
import type { News as Told } from "@loft/domain/Change";
import { ThreadId } from "@loft/domain/Thread";
import type { PluginId } from "@loft/domain/Plugin";
import { schemaOf } from "@loft/plugin/server/Tables";
import type { Topics } from "@loft/plugin/server/Tables";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Tuple from "effect/Tuple";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";

import { Changes, OwnSignal } from "./Changes.ts";
import type { Signal } from "./Changes.ts";
import { makeBoard } from "./board.ts";
import { listenTo } from "./listen.ts";
import {
  BRANCH,
  CHANNEL,
  LIMITED,
  ROW,
  SERVER,
  SIGNED_OUT,
  THREAD,
  watchTables,
  watchTopics,
} from "./watchedTables.ts";

/** How long a listener is left alone after it was told something. */
const PAUSE = Duration.millis(200);
/** After as long without a word the database is asked for one: a connection can end without anybody saying so. */
const SILENCE = Duration.minutes(1);
const ANSWER = Duration.seconds(10);

/** Of more rows at once the whole list is told, which is sooner read then. */
const MOST_ROWS = 50;

const isChange = Schema.is(Change);
const isRows = Schema.is(ChangedRows);

type News =
  | { readonly _tag: "Topic"; readonly topic: Change }
  | { readonly _tag: "Row"; readonly row: ChangedRows }
  | { readonly _tag: "Thread"; readonly threadId: ThreadId }
  | { readonly _tag: "Turn" }
  /** Nobody knows what changed: the database could not say it for a while. */
  | { readonly _tag: "Anything" };

/** What a watcher was not told yet. Of a topic there is all, or some rows. */
interface Untold {
  readonly topics: ReadonlySet<Change>;
  readonly onlyUnread: boolean;
  readonly rows: ReadonlyMap<ChangedRows["topic"], ReadonlySet<string>>;
}
const NOTHING: Untold = { topics: new Set(), rows: new Map(), onlyUnread: true };

const withTopic = ({ topics, rows, onlyUnread }: Untold, topic: Change): Untold => ({
  onlyUnread,
  topics: new Set(topics).add(topic),
  rows: new Map([...rows].filter(([of]) => of !== topic)),
});
const withRow = (untold: Untold, row: ChangedRows): Untold => {
  const { topic, ids } = row;
  if (untold.topics.has(topic)) {
    return untold;
  }
  const all = new Set([...(untold.rows.get(topic) ?? []), ...ids]);
  return all.size > MOST_ROWS
    ? withTopic(untold, topic)
    : {
        ...untold,
        onlyUnread: untold.onlyUnread && (row.topic !== "threads" || row.onlyUnread === true),
        rows: new Map(untold.rows).set(topic, all),
      };
};
const asTold = ({ topics, rows, onlyUnread }: Untold): ReadonlyArray<Told> => [
  ...topics,
  ...[...rows]
    .map(([topic, ids]) =>
      topic === "threads" && onlyUnread ? { topic, ids: [...ids], onlyUnread: true } : { topic, ids: [...ids] },
    )
    .filter(isRows),
];

/** As the database says it: the topic, and the ID behind it. */
const rowIn = (told: string): unknown => {
  const [topic, id, change] = told.slice(ROW.length).split(":");
  return { topic, ids: [id], ...(change === "unread" ? { onlyUnread: true } : {}) };
};

const SignalText = Schema.fromJsonString(OwnSignal.mapMembers(Tuple.map(Schema.fieldsAssign({ from: Schema.String }))));
const encodeSignal = Schema.encodeEffect(SignalText);
const decodeSignal = Schema.decodeUnknownOption(SignalText);

export const makeChanges = Effect.fn("makeChanges")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const postgres = yield* Effect.serviceOption(PgClient.PgClient);
  const listenReady = yield* Deferred.make<void>();
  let isOwnListening = false;
  if (Option.isNone(postgres)) {
    yield* Deferred.succeed(listenReady, undefined);
  }
  const server = yield* (yield* SecureRandom.SecureRandom).uuidV4();
  const signals = yield* PubSub.unbounded<Signal>();
  const board = makeBoard<News>();
  /** Those of plugins that run. */
  const ofPlugins = new Set<PluginTopic>();
  const all = (): ReadonlyArray<Change> => [...Topic.literals, ...ofPlugins];

  const passOn = (told: string) => {
    if (told === SIGNED_OUT) {
      return PubSub.publish<Signal>(signals, { kind: "signedOut" });
    }
    if (told === LIMITED) {
      return PubSub.publish<Signal>(signals, { kind: "limited" });
    }
    if (told.startsWith(SERVER)) {
      const signal = Option.getOrUndefined(decodeSignal(told.slice(SERVER.length)));
      // Its own come back too, and another version may say what this one does not know.
      return signal === undefined || signal.from === server ? Effect.void : PubSub.publish(signals, signal);
    }
    if (told.startsWith(THREAD)) {
      return board.tell({ _tag: "Thread", threadId: ThreadId.make(told.slice(THREAD.length)) });
    }
    if (told.startsWith(ROW)) {
      const row = rowIn(told);
      return isRows(row) ? board.tell({ _tag: "Row", row }) : Effect.void;
    }
    if (told === BRANCH) {
      return board.tell({ _tag: "Turn" });
    }
    return isChange(told) ? board.tell({ _tag: "Topic", topic: told }) : Effect.void;
  };

  yield* watchTables;
  yield* Effect.gen(function* () {
    const { next } = yield* listenTo(CHANNEL).pipe(Effect.tapError(() => Deferred.succeed(listenReady, undefined)));
    if (Option.isSome(postgres)) {
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          isOwnListening = true;
        }),
        () =>
          Effect.sync(() => {
            isOwnListening = false;
          }),
      );
      yield* Deferred.succeed(listenReady, undefined);
    }
    yield* board.tell({ _tag: "Anything" });
    const askForOne = Effect.andThen(sql`SELECT pg_notify(${CHANNEL}, '')`, Effect.timeout(next, ANSWER));
    return yield* next.pipe(
      Effect.timeoutOrElse({ duration: SILENCE, orElse: () => askForOne }),
      Effect.flatMap(passOn),
      Effect.forever,
    );
  }).pipe(
    Effect.scoped,
    Effect.tapError((error) => Effect.logWarning("The database does not tell of changes", { error })),
    Effect.retry(Schedule.spaced(Duration.seconds(5))),
    Effect.forkScoped,
  );

  const ownListeners = Effect.andThen(
    Effect.timeoutOption(Deferred.await(listenReady), Duration.seconds(5)),
    Effect.sync(() => (isOwnListening ? 1 : 0)),
  );

  const signalInChanges = Effect.fn("Changes.signal")(function* (signal: OwnSignal) {
    const text = yield* Effect.orDie(encodeSignal({ ...signal, from: server }));
    // Whoever waits for it looks again after a while anyway.
    yield* Effect.ignore(sql`SELECT pg_notify(${CHANNEL}, ${`${SERVER}${text}`})`, {
      log: "Debug",
      message: "Other servers were not told",
    });
  });

  const signalsInChanges = Effect.map(PubSub.subscribe(signals), (own) => ({ next: PubSub.take(own) }));

  const topicsInChanges = Stream.unwrap(
    Effect.gen(function* () {
      const { take } = yield* board.read<Untold>((untold, news) => {
        switch (news._tag) {
          case "Topic":
            return withTopic(untold ?? NOTHING, news.topic);
          case "Row":
            return withRow(untold ?? NOTHING, news.row);
          case "Anything":
            return { ...NOTHING, topics: new Set(all()) };
          case "Thread":
          case "Turn":
            return untold;
        }
      });
      return Stream.concat(
        Stream.succeed<ReadonlyArray<Told>>(all()),
        Stream.fromEffectRepeat(Effect.map(Effect.andThen(Effect.sleep(PAUSE), take), asTold)),
      );
    }),
  );

  const threadsInChanges = Stream.unwrap(
    Effect.map(
      board.read<ReadonlySet<ThreadId> | "all">((threads, news) => {
        switch (news._tag) {
          case "Thread":
            return threads === "all" ? threads : new Set(threads).add(news.threadId);
          case "Anything":
            return "all";
          case "Topic":
          case "Row":
          case "Turn":
            return threads;
        }
      }),
      ({ take }) => Stream.fromEffectRepeat(take),
    ),
  );

  const turns = Stream.unwrap(
    Effect.map(
      // After an outage all topics are told anyway.
      board.read<true>((turned, { _tag }) => (_tag === "Turn" ? true : turned)),
      ({ take }) => Stream.fromEffectRepeat(Effect.asVoid(take)),
    ),
  );

  const tell = Effect.fnUntraced(function* (topic: Topic) {
    return yield* board.tell({ _tag: "Topic", topic });
  });

  const tellOf = Effect.fnUntraced(function* (plugin: PluginId, topic: string) {
    return yield* board.tell({ _tag: "Topic", topic: PluginTopic.make(`${plugin}/${topic}`) });
  });

  const watch = Effect.fn("Changes.watch")(function* (plugin: PluginId, topics: Topics) {
    const named = Object.fromEntries(
      Object.entries(topics).map(([topic, tables]) => [PluginTopic.make(`${plugin}/${topic}`), tables]),
    );
    yield* Effect.provideService(watchTopics(named, schemaOf(plugin)), SqlClient.SqlClient, sql);
    const names = Object.keys(named).map((name) => PluginTopic.make(name));
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        for (const name of names) {
          ofPlugins.add(name);
        }
      }),
      () =>
        Effect.sync(() => {
          for (const name of names) {
            ofPlugins.delete(name);
          }
        }),
    );
    // While it did not run, nobody could ask.
    yield* Effect.forEach(names, (topic) => board.tell({ _tag: "Topic", topic }), { discard: true });
  });

  return Changes.of({
    server,
    ownListeners,
    signal: signalInChanges,
    signals: signalsInChanges,
    topics: topicsInChanges,
    threads: threadsInChanges,
    turns,
    tell,
    tellOf,
    watch,
  });
});

export const ChangesLive = Layer.effect(Changes, makeChanges());
