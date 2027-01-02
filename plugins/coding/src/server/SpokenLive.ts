import { millisOf, rows, uuid } from "@loft/database/Store";
import { query } from "@loft/database/statements";
import { parseMentionHref } from "@loft/domain/Mention";
import { ThreadId } from "@loft/domain/Thread";
import type { ProjectId } from "@loft/domain/Project";
import { Threads } from "@loft/plugin/server/Threads";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import type { ForgeAdapter } from "../contract/Adapters.ts";
import { itemKey } from "../contract/Forge.ts";
import type { Account, ForgeKind, ItemRef } from "../contract/Forge.ts";
import { refOfMention } from "../mention.ts";
import { itemAt } from "../pages.ts";
import { Accounts } from "../contract/Accounts.ts";
import { Forges } from "./Forges.ts";
import { Repositories } from "./Repositories.ts";
import { Spoken } from "./Spoken.ts";
import type { Subject } from "./Spoken.ts";

const MOST = 200;
const AT_ONCE = 4;

const Row = Schema.Struct({ threadId: ThreadId, link: Schema.String, at: Schema.Finite });
type Row = typeof Row.Type;
const asSpoken = rows(Row);
const asThreads = rows(Schema.Struct({ id: ThreadId }));

const keyOf = ({ address, ...ref }: Subject) => itemKey(address, ref);

/** What a link is of, on one of the hosts that there are accounts on. */
const subjectOf = (
  link: string,
  accounts: ReadonlyArray<Account>,
  adapters: ReadonlyMap<ForgeKind, ForgeAdapter>,
): Subject | undefined => {
  const mention = parseMentionHref(link);
  if (mention !== undefined) {
    const ref =
      mention.kind === "pull" || mention.kind === "issue" ? refOfMention(mention.kind, mention.id) : undefined;
    const account = accounts.find(({ id }) => id === ref?.accountId);
    return ref === undefined || account === undefined
      ? undefined
      : { address: account.address, repository: ref.repository, kind: ref.kind, number: ref.number };
  }
  const found = itemAt(link, accounts, (kind) => adapters.get(kind)?.forge.pages);
  return found === undefined
    ? undefined
    : { address: found.address, repository: found.repository, kind: found.kind, number: found.number };
};

export const makeSpoken = Effect.fn("makeSpoken")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const accounts = yield* Accounts;
  const forges = yield* Forges;
  const repositories = yield* Repositories;
  const { isShown, line } = yield* Threads;

  /** What threads show, each link once for a thread, those of late first. */
  const spoken = (threads: ReadonlyArray<ThreadId> | undefined, condition: Statement.Fragment) =>
    sql`
      WITH RECURSIVE ${line(threads)}
      SELECT l.thread_id::text AS "threadId", s.link,
        ${millisOf(sql, sql`max(s.said_at)`)} AS at
      FROM plugin_coding.spoken s
      JOIN line l ON l.branch_id = s.branch_id AND ${isShown(sql`s.position`)}
      WHERE ${condition} GROUP BY l.thread_id, s.link ORDER BY max(s.said_at) DESC, s.link
    `.pipe(asSpoken, query);

  const speakers = Effect.fn("Spoken.speakers")(function* (ref: ItemRef) {
    const all = yield* accounts.list;
    const adapters = yield* forges.adapters;
    const address = all.find(({ id }) => id === ref.accountId)?.address;
    if (address === undefined) {
      return [];
    }
    const wanted = keyOf({ ...ref, address });
    // The database cannot read a link, but every one that is meant has the number in it.
    const found = (yield* spoken(undefined, sql`strpos(s.link, ${String(ref.number)}) > 0`)).filter(({ link }) => {
      const subject = subjectOf(link, all, adapters);
      return subject !== undefined && keyOf(subject) === wanted;
    });
    const last = new Map<ThreadId, number>();
    for (const { threadId, at } of found) {
      last.set(threadId, Math.max(at, last.get(threadId) ?? 0));
    }
    return [...last].map(([threadId, at]) => ({ threadId, at })).toSorted((one, other) => other.at - one.at);
  });

  const ofThread = Effect.fn("Spoken.ofThread")(function* (id: ThreadId) {
    const all = yield* accounts.list;
    const adapters = yield* forges.adapters;
    return (yield* spoken([id], sql`true`)).slice(0, MOST).flatMap(({ link }) => subjectOf(link, all, adapters) ?? []);
  });

  const inProject = Effect.fn("Spoken.inProject")(function* (id: ProjectId) {
    const usable = yield* accounts.usableIn(id);
    const threads = yield* sql`SELECT id::text FROM threads WHERE project_id = ${uuid(id)}`.pipe(asThreads, query);
    if (usable.length === 0 || threads.length === 0) {
      return [];
    }
    const all = yield* accounts.list;
    const adapters = yield* forges.adapters;
    const subjects = new Map<string, Omit<Row, "link"> & { readonly subject: Subject }>();
    for (const { threadId, link, at } of yield* spoken(
      threads.map((thread) => thread.id),
      sql`true`,
    )) {
      const subject = subjectOf(link, all, adapters);
      const key = subject === undefined ? undefined : `${threadId} ${keyOf(subject)}`;
      if (subject !== undefined && key !== undefined && !subjects.has(key)) {
        subjects.set(key, { threadId, at, subject });
      }
    }
    const items = yield* Effect.forEach(
      [...subjects.values()].slice(0, MOST),
      Effect.fnUntraced(function* ({ threadId, at, subject: { address, ...item } }) {
        const [first, ...others] = usable.filter((account) => account.address === address);
        // Only where there are several is it looked which one can see it.
        const accountId =
          others.length === 0
            ? first?.id
            : (yield* repositories.choice({ address, repository: item.repository }, usable)).accountId;
        return accountId === undefined || accountId === null ? [] : [{ threadId, at, ref: { ...item, accountId } }];
      }),
      { concurrency: AT_ONCE },
    );
    return items.flat();
  });

  return Spoken.of({ speakers, ofThread, inProject });
});

export const SpokenLive = Layer.effect(Spoken, makeSpoken());
