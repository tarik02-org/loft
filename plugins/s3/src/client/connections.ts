import { asking } from "@loft/plugin/client/ask";
import { usePluginChange } from "@loft/plugin/client/change";
import { clientOf } from "@loft/plugin/client/OtherHalf";
import { makePluginContext } from "@loft/plugin/client/shared";
import { useQuery } from "@tanstack/react-query";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { BucketId, ConnectionId, S3Connection, SaveBucket, SaveConnection } from "../Connection.ts";
import { S3Rpcs, SENT_AGAIN } from "../S3Rpcs.ts";
import { PLUGIN, TOPICS } from "../topics.ts";

export const makeClient = clientOf(S3Rpcs, SENT_AGAIN);

/** What the plugin knows here, for whatever draws it. */
export class Client extends Context.Service<Client, Effect.Success<typeof makeClient>>()("s3/Client") {}

const { within, useShared: useClient } = makePluginContext<Client["Service"]>();
export { within };

const KEY = [PLUGIN, TOPICS.connections];
/** All of them, with why they are not known. */
export function useConnectionList() {
  const client = useClient();
  return useQuery({ queryKey: KEY, staleTime: Infinity, queryFn: asking(() => client.connections()) });
}
export const useS3Connection = (id: ConnectionId): S3Connection | undefined =>
  useConnectionList().data?.find((one) => one.id === id);

export function useSaveConnection() {
  const client = useClient();
  return usePluginChange(KEY, (connection: SaveConnection & { readonly newId?: string }) =>
    client.saveConnection(connection),
  );
}
export function useRemoveConnection() {
  const client = useClient();
  return usePluginChange(KEY, (id: ConnectionId) => client.removeConnection({ id }));
}
/** What the key of a connection lists now, asked anew each time. */
export function useFoundBuckets(id: ConnectionId) {
  const client = useClient();
  return useQuery({
    queryKey: [PLUGIN, "found", id],
    queryFn: asking(() => client.findBuckets({ id })),
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
  });
}
export function useAddBuckets() {
  const client = useClient();
  return usePluginChange(KEY, (wanted: { readonly id: ConnectionId; readonly buckets: ReadonlyArray<string> }) =>
    client.addBuckets(wanted),
  );
}
export function useSaveBucket() {
  const client = useClient();
  return usePluginChange(KEY, (bucket: SaveBucket & { readonly newId: string }) => client.saveBucket(bucket));
}
export function useRemoveBucket() {
  const client = useClient();
  return usePluginChange(KEY, (id: BucketId) => client.removeBucket({ id }));
}
