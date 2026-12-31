import type { ZoneId } from "@loft/domain/Zone";
import { connectionRowsTest, NOT_HELD } from "@loft/plugin-chat/testing/connectionRowsTest";
import type { HeldRow } from "@loft/plugin-chat/testing/connectionRowsTest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { WorkspaceId } from "../Workspace.ts";
import { WorkspaceStore } from "./WorkspaceStore.ts";
import type { StoredWorkspace, WrittenWorkspace } from "./WorkspaceStore.ts";

export interface WorkspaceRow extends Omit<WrittenWorkspace, "version">, HeldRow {
  readonly version: number;
  readonly tokenProblem: string | null;
  readonly createdAt: number;
}
/** The table, which all servers have, in the order in which its rows came, and what else the database has. */
export interface WorkspaceTables {
  readonly workspaces: Map<string, WorkspaceRow>;
  readonly zones: ReadonlySet<ZoneId>;
}

const storedOf = (
  { secret: _secret, holder: _holder, heldUntil, isHeard, way, appToken, ...row }: WorkspaceRow,
  now: number,
): StoredWorkspace => {
  if (way === "webhook") {
    return { ...row, way, appToken, isHeard };
  }
  if (appToken === null) {
    throw new Error("One with a socket has a token for it");
  }
  return { ...row, way, appToken, isHeard: isHeard && heldUntil > now };
};

/** `WorkspaceStore` in memory, as one server has it. */
export const workspaceStoreTest = ({ workspaces, zones }: WorkspaceTables) =>
  Layer.sync(WorkspaceStore, () => {
    const list = Effect.map(Clock.currentTimeMillis, (now) =>
      [...workspaces.values()].map((row) => storedOf(row, now)),
    );
    const secrets = () =>
      [...workspaces.values()].flatMap(({ id, secret }) => (secret === null ? [] : [{ name: id, sealed: secret }]));

    return {
      ...connectionRowsTest(workspaces),
      list,
      at: (hookKey) => Effect.map(list, (all) => all.find((one) => one.hookKey === hookKey && one.way === "webhook")),
      write: ({ version, secret, ...written }) =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          const { id, teamId, hookKey, way, zoneId } = written;
          const before = workspaces.get(id);
          const isTaken = [...workspaces.values()].some(
            (one) => one.id !== id && (one.teamId === teamId || one.hookKey === hookKey),
          );
          if (isTaken || !zones.has(zoneId) || (version !== null && before?.version !== version)) {
            return undefined;
          }
          const row = {
            ...NOT_HELD,
            createdAt: now,
            ...before,
            ...written,
            teamId: before?.teamId ?? teamId,
            secret: secret ?? before?.secret ?? null,
            version: (before?.version ?? 0) + 1,
            isHeard: before?.isHeard === true && before.way === "webhook" && way === "webhook" && secret === null,
            problem: null,
            needsPerson: false,
            tokenProblem: null,
          };
          if (way === "webhook" ? row.secret === null : row.appToken === null) {
            throw new Error("The table refuses one that can be heard in no way");
          }
          workspaces.set(id, row);
          return storedOf(row, now);
        }),
      secretOf: (id: WorkspaceId) => Effect.sync(() => workspaces.get(id)?.secret ?? undefined),
      secrets: Effect.sync(secrets),
      setTokenProblem: (id, tokenProblem) =>
        Effect.sync(() => {
          const row = workspaces.get(id);
          if (row !== undefined) {
            workspaces.set(id, { ...row, tokenProblem });
          }
        }),
    };
  });
