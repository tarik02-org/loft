import { AuthStatus } from "@loft/domain/Auth";
import { LoftRpcs } from "@loft/domain/LoftRpcs";
import type { ProjectId } from "@loft/domain/Project";
import { ProjectFolder } from "@loft/domain/ProjectFolder";
import { Request } from "@loft/domain/Request";
import type { ThreadId } from "@loft/domain/Thread";
import type { QueryKey } from "@tanstack/react-query";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";

import { authQuery, queryClient } from "#/connection/client.ts";
import { connection } from "#/connection/connection.ts";
import { KEYS } from "#/connection/keys.ts";
import { forgetLast, keepLast } from "#/connection/lastRead.ts";
import { kindOf } from "#/connection/kept.ts";
import type { Kind } from "#/connection/kept.ts";
import { queries } from "#/queries/lists.ts";

/** What answers each of them. */
const ANSWERS = {
  zones: "zones.list",
  environments: "environments.list",
  models: "providers.models",
  profiles: "profiles.list",
  settings: "settings.get",
  policies: "policies.list",
  levels: "levels.list",
  providers: "providers.list",
  harnesses: "harnesses.list",
  keychain: "credentials.list",
  mcpServers: "mcp.list",
  skills: "skills.list",
  turnedOff: "turnedOff.list",
  equipment: "equipment.list",
  projects: "projects.list",
  threads: "threads.list",
  older: "threads.older",
  waits: "threads.waits",
  outcomes: "projects.outcomes",
  subscriptions: "subscriptions.list",
  machines: "machines.list",
  computers: "computers.list",
  templates: "machines.templates",
  environmentProviders: "machines.providers",
  requests: "requests.open",
} as const satisfies Record<keyof typeof queries, RpcGroup.Rpcs<typeof LoftRpcs>["_tag"]>;

interface KeptList {
  readonly queryKey: QueryKey;
  readonly kind: Kind<unknown>;
}
const listOf = (name: keyof typeof ANSWERS): KeptList => {
  // SAFETY: `ANSWERS` names only requests of this group, and what the server answers has no needs of its own.
  const answer = LoftRpcs.requests.get(ANSWERS[name])?.successSchema as Schema.Codec<unknown, unknown>;
  return { queryKey: queries[name].queryKey, kind: kindOf(`list/${name}`, answer) };
};

/** All that the app has before anything of it is drawn, by the names of the queries. */
const KEPT = new Map<string, KeptList>(
  // SAFETY: these are its own keys.
  (Object.keys(ANSWERS) as ReadonlyArray<keyof typeof ANSWERS>)
    .map(listOf)
    .map((list) => [list.queryKey.join("/"), list]),
);
const AUTH = kindOf("auth", AuthStatus);
/** What agents asked in a thread, by its ID. */
const ASKED = kindOf("asked", Schema.Array(Request));
/** The folders that a project works in, by its ID: they are named under each message field of it. */
const FOLDERS = kindOf("folders", Schema.Array(ProjectFolder));

/** By what it is told what waits for the person, and which threads work. */
const NOW = [queries.threads, queries.requests].map(({ queryKey }) => queryKey.join("/"));

const nameOf = (queryKey: QueryKey) => queryKey.join("/");

const keep = <Value>(kind: Kind<Value>, key: string, data: Value | undefined) =>
  data === undefined ? Effect.void : kind.set(key, data);

const keepingOne =
  <Value>(kind: Kind<Value>) =>
  (id: string, queryKey: QueryKey) =>
    keep(kind, id, queryClient.getQueryData<Value>(queryKey));
/** What keeps those of one thread or project, by the first part of the names of their queries. */
const OF_ONE = new Map<unknown, (id: string, queryKey: QueryKey) => Effect.Effect<void>>([
  [KEYS.requests[0], keepingOne(ASKED)],
  [KEYS.folders[0], keepingOne(FOLDERS)],
]);

/** What keeps a query on this device as it is by then; nothing for one that is not kept. */
const keepingOf = (queryKey: QueryKey): (() => Effect.Effect<void>) | undefined => {
  const list = KEPT.get(nameOf(queryKey));
  const [topic, id, ...more] = queryKey;
  const ofOne = OF_ONE.get(topic);
  return list !== undefined
    ? () => keep(list.kind, "", queryClient.getQueryData(queryKey))
    : ofOne !== undefined && typeof id === "string" && more.length === 0
      ? () => ofOne(id, queryKey)
      : nameOf(queryKey) === nameOf(authQuery.queryKey)
        ? () => keep(AUTH, "", queryClient.getQueryData(authQuery.queryKey))
        : undefined;
};

const keepSoon = (queryKey: QueryKey) => {
  const write = keepingOf(queryKey);
  if (write !== undefined) {
    keepLast(`list/${nameOf(queryKey)}`, write);
  }
};

/** Puts what this device had where the server has not answered yet. It is no news, and is asked for all the same. */
const show = (queryKey: QueryKey, data: unknown): void => {
  if (data !== undefined && queryClient.getQueryData(queryKey) === undefined) {
    queryClient.setQueryData(queryKey, data, { updatedAt: 0 });
    if (queryClient.getQueryState(queryKey)?.fetchStatus === "idle") {
      void queryClient.invalidateQueries({ queryKey, exact: true });
    }
  }
};

/** Keeps the lists on this device as they are, from now on. */
export const keepLists = (): void => {
  /** What the server has answered itself. */
  const said = new Set<string>();
  queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== "updated" || event.action.type !== "success" || event.query.state.dataUpdatedAt === 0) {
      return;
    }
    const { queryKey } = event.query;
    if (event.action.manual !== true) {
      said.add(nameOf(queryKey));
      if (connection.getState().isUnsure && NOW.every((name) => said.has(name))) {
        connection.setState({ isUnsure: false });
      }
    }
    keepSoon(queryKey);
  });
  // Whether somebody is signed in may be known before the rest of the app is there.
  keepSoon(authQuery.queryKey);
};

/**
 * Has the app begin with what this device has, while the server is asked for the same. Nothing comes of it where nobody
 * was signed in, or only for a session that is over by now.
 */
export const openFromLast: Effect.Effect<void> = Effect.gen(function* () {
  const [status, lists] = yield* Effect.all(
    [
      AUTH.get(""),
      Effect.forEach(KEPT.values(), ({ queryKey, kind }) => Effect.map(kind.get(""), (data) => ({ queryKey, data })), {
        concurrency: "unbounded",
      }),
    ],
    { concurrency: "unbounded" },
  );
  if (status?.state !== "signedIn" || status.until === undefined) {
    return;
  }
  if (status.until <= (yield* Clock.currentTimeMillis)) {
    yield* forgetLast;
    return;
  }
  const answered = queryClient.getQueryData(authQuery.queryKey);
  if (answered !== undefined && answered.state !== "signedIn") {
    return;
  }
  const { isConnected } = connection.getState();
  connection.setState({
    isFromLast: !isConnected,
    isUnsure: NOW.some((name) => queryClient.getQueryData(name.split("/")) === undefined),
  });
  for (const { queryKey, data } of lists) {
    show(queryKey, data);
  }
  // With that the app is drawn.
  show(authQuery.queryKey, status);
});

/** The same for what agents asked in a thread that is opened. */
export const showAsked = (threadId: ThreadId): Effect.Effect<void> =>
  Effect.map(ASKED.get(threadId), (asked) => {
    show([...KEYS.requests, threadId], asked);
  });

/** Those of which that is kept. */
export const keptAsked: Effect.Effect<ReadonlyArray<string>> = ASKED.keys;
/** Drops it of one that is gone. */
export const dropAsked = (threadId: string): Effect.Effect<void> => ASKED.drop(threadId);

/** The folders of a project that is opened. */
export const showFolders = (projectId: ProjectId): Effect.Effect<void> =>
  Effect.map(FOLDERS.get(projectId), (folders) => {
    show([...KEYS.folders, projectId], folders);
  });

/** Drops those of projects that are not there any more. */
export const dropFolders = (left: ReadonlySet<string>): Effect.Effect<void> => FOLDERS.dropOthers(left);
