import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { behind } from "../Host.ts";
import type { HostId, Shell } from "../Host.ts";
import { HostStore } from "./HostStore.ts";
import type { HostUpload, StoredHost } from "./HostStore.ts";

interface UploadInMemory extends HostUpload {
  readonly touchedAt: number;
}
const uploadOf = (upload: UploadInMemory | undefined): HostUpload | undefined => {
  if (upload === undefined) {
    return undefined;
  }
  const { touchedAt: _touchedAt, ...known } = upload;
  return known;
};

/** `HostStore` in memory. What goes with a zone is only in `hostStoreLive.test.ts`. */
export const HostStoreTest = Layer.effect(
  HostStore,
  Effect.sync(() => {
    const hosts = new Map<HostId, StoredHost>();
    const shells = new Map<string, Shell>();
    const uploads = new Map<string, UploadInMemory>();
    const change = (id: HostId, more: Partial<StoredHost>) =>
      Effect.sync(() => {
        const host = hosts.get(id);
        if (host !== undefined) {
          hosts.set(id, { ...host, ...more });
        }
      });
    const those = (isIt: (shell: Shell) => boolean) => Effect.sync(() => [...shells.values()].filter(isIt));
    return HostStore.of({
      all: Effect.sync(() =>
        [...hosts.values()].toSorted((one, other) => (one.name.toLowerCase() < other.name.toLowerCase() ? -1 : 1)),
      ),
      put: (host) =>
        Effect.suspend(() => {
          const isTaken = [...hosts.values()].some(
            ({ id, name }) => id !== host.id && name.toLowerCase() === host.name.toLowerCase(),
          );
          if (isTaken) {
            return Effect.die(new Error("There is such a host already"));
          }
          hosts.set(host.id, { ...host, key: hosts.get(host.id)?.key ?? null });
          return Effect.void;
        }),
      rename: (id, name) => change(id, { name }),
      trust: (id, key) => change(id, { key }),
      remove: (id) =>
        Effect.sync(() => {
          hosts.delete(id);
          for (const host of behind([...hosts.values()], id)) {
            hosts.set(host.id, { ...host, jumpIds: host.jumpIds.filter((one) => one !== id) });
          }
          for (const shell of [...shells.values()].filter(({ hostId }) => hostId === id)) {
            shells.delete(shell.id);
          }
          for (const upload of [...uploads.values()].filter(({ hostId }) => hostId === id)) {
            uploads.delete(upload.id);
          }
        }),
      shells: Effect.sync(() => [...shells.values()]),
      shell: (id) => Effect.sync(() => shells.get(id)),
      pageOf: (id) =>
        Effect.map(
          those(({ hostId, isPage }) => hostId === id && isPage),
          ([shell]) => shell,
        ),
      shellsOf: (id) => those(({ hostId }) => hostId === id),
      open: (shell, instead) =>
        Effect.sync(() => {
          const before = shells.get(shell.id);
          const isFree =
            instead === null
              ? before === undefined &&
                !(shell.isPage && [...shells.values()].some((one) => one.isPage && one.hostId === shell.hostId))
              : before?.terminalId === instead;
          if (isFree) {
            shells.set(shell.id, {
              ...shell,
              ...(before === undefined ? {} : { hostId: before.hostId, isPage: before.isPage }),
            });
          }
          return isFree;
        }),
      beginUpload: (upload) =>
        Effect.map(
          Clock.currentTimeMillis,
          (touchedAt) => void uploads.set(upload.id, { ...upload, written: 0, touchedAt }),
        ),
      upload: (id) => Effect.sync(() => uploadOf(uploads.get(id))),
      written: (id, written) =>
        Effect.map(Clock.currentTimeMillis, (touchedAt) => {
          const before = uploads.get(id);
          if (before !== undefined) {
            uploads.set(id, { ...before, written, touchedAt });
          }
        }),
      endUpload: (id) => Effect.sync(() => void uploads.delete(id)),
      abandoned: (before) =>
        Effect.sync(() =>
          [...uploads.values()].filter(({ touchedAt }) => touchedAt < before).flatMap((one) => uploadOf(one) ?? []),
        ),
      close: (id) => Effect.sync(() => void shells.delete(id)),
    });
  }),
);
