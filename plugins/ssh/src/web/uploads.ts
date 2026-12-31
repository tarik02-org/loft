import type { Upload } from "@loft/plugin/web/upload";
import type { Start } from "@loft/plugin/client/start";
import { orTell } from "@loft/plugin/client/tell";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { useSyncExternalStore } from "react";

import type { HostId } from "../Host.ts";
import { uploadPath } from "../client/files.ts";

/** A file that is on its way to a host. */
export interface Uploading {
  readonly key: string;
  readonly hostId: HostId;
  /** Where it goes. */
  readonly path: string;
  readonly name: string;
  /** How much of it is there, from 0 to 1. */
  readonly sent: number;
  readonly stop: () => void;
}
interface Wanted {
  readonly hostId: HostId;
  readonly path: string;
  readonly file: File;
  readonly replaces: boolean;
}

const NONE: ReadonlyArray<Uploading> = [];

/** They go on while nobody looks at the files of the host. */
const makeUploads = () => {
  let all = NONE;
  /** How many have arrived. */
  let count = 0;
  const heard = new Set<() => void>();
  const become = (next: ReadonlyArray<Uploading>) => {
    all = next;
    for (const tell of heard) {
      tell();
    }
  };
  return {
    subscribe: (tell: () => void) => {
      heard.add(tell);
      return () => {
        heard.delete(tell);
      };
    },
    all: () => all,
    arrived: () => count,
    send: (start: Start, upload: Upload, { hostId, path, file, replaces }: Wanted) => {
      const key = crypto.randomUUID();
      const leave = () => {
        become(all.filter((one) => one.key !== key));
      };
      const stopped = Deferred.makeUnsafe<void>();
      const arrive = upload(uploadPath(hostId, path, replaces), file, (sent) => {
        become(all.map((one) => (one.key === key ? { ...one, sent } : one)));
      }).pipe(
        Effect.map(() => {
          count += 1;
        }),
        Effect.raceFirst(Deferred.await(stopped)),
        Effect.ensuring(Effect.sync(leave)),
        orTell(`Couldn't upload ${file.name}`),
      );
      const stop = () => {
        // The host takes a moment to tidy up what it has.
        leave();
        Deferred.doneUnsafe(stopped, Effect.void);
      };
      become([...all, { key, hostId, path, name: file.name, sent: 0, stop }]);
      start(arrive);
    },
  };
};
export const uploads = makeUploads();

export const useUploads = (hostId: HostId): ReadonlyArray<Uploading> =>
  useSyncExternalStore(uploads.subscribe, uploads.all).filter((one) => one.hostId === hostId);
/** Another number once one has arrived, wherever it went. */
export const useArrived = (): number => useSyncExternalStore(uploads.subscribe, uploads.arrived);
