import { asking } from "@loft/plugin/client/ask";
import { useQuery } from "@tanstack/react-query";

import { PLUGIN } from "../Server.ts";
import type { Server } from "../Server.ts";
import type { Client } from "../client/client.ts";
import { TOPICS } from "../topics.ts";

const NONE: ReadonlyArray<Server> = [];

export interface ServersProps {
  readonly client: Client["Service"];
}

export const useServers = (client: Client["Service"]) =>
  useQuery({
    queryKey: [PLUGIN, TOPICS.servers],
    queryFn: asking(() => client.servers()),
    staleTime: Infinity,
  }).data ?? NONE;
