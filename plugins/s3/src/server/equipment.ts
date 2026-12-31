import { Equipment } from "@loft/plugin/server/Equipment";
import type { PluginInstance } from "@loft/plugin/server/Equipment";
import { Keychain } from "@loft/plugin/server/Keychain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { S3Connection } from "../Connection.ts";
import { PLUGIN } from "../topics.ts";
import { Connections } from "./Connections.ts";

const instancesOf = ({
  id,
  name,
  hasAll,
  credential,
  zones,
  endpoint,
  buckets,
}: S3Connection): ReadonlyArray<PluginInstance> => {
  const { host } = new URL(endpoint);
  const shared = { kind: PLUGIN, zones, group: name, problem: null };
  return [
    // One for all of them, however many there are.
    ...(hasAll
      ? [
          {
            ...shared,
            kindName: "S3 connection",
            name,
            about: `All buckets at ${host}`,
            credential,
            row: id,
          },
        ]
      : []),
    ...buckets.map((bucket) => ({
      ...shared,
      kindName: "S3 bucket",
      name: bucket.name,
      about: bucket.about === "" ? `A bucket at ${host}` : bucket.about,
      credential: bucket.credential,
      row: bucket.id,
    })),
  ];
};

/** What threads can work with: buckets one by one, and connections whose buckets are all open. */
const instances = Equipment.addMade(
  Effect.map(Connections, ({ list }) => ({ list: Effect.map(list, (all) => all.flatMap(instancesOf)) })),
);

/** The keys of the other connections, which are no equipment themselves. */
const keys = Keychain.addMade(
  Effect.map(Connections, ({ list }) => ({
    credentials: Effect.map(list, (all) =>
      all
        .filter(({ hasAll }) => !hasAll)
        .map(({ id, name, credential, zones }) => ({
          credential,
          kindName: "S3 connection",
          name,
          row: id,
          zones,
          problem: null,
        })),
    ),
  })),
);

export const equipment = Layer.merge(instances, keys);
