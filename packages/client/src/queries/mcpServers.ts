import { answered } from "@loft/utils/answering";
import { orAway } from "@loft/plugin/client/ask";
import { placeOf } from "@loft/domain/McpServer";
import type * as Mcp from "@loft/domain/McpServer";
import type { AnswerFoundServers } from "@loft/domain/McpFile";
import type { ProjectId } from "@loft/domain/Project";
import type { TryMcpServer } from "@loft/domain/McpTrial";
import { ask } from "@loft/plugin/host/ask";
import { queryOptions, useQueries, useQuery } from "@tanstack/react-query";
import * as Effect from "effect/Effect";

import { client, orUnread } from "#/connection/client.ts";
import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { goToSignIn } from "#/connection/signingIn.ts";
import { useChange } from "#/queries/change.ts";

/** Asks the server itself, which can take long. */
export const mcpStatusKey = (name: Mcp.McpServerName) => [...KEYS.mcpStatus, name];

const statusOf = (name: Mcp.McpServerName) =>
  queryOptions({
    queryKey: mcpStatusKey(name),
    queryFn: () => ask(loft["mcp.status"]({ name })),
    // An answer says already that a server is away.
    retry: false,
  });
/** Without `asks`, only what it has said before. */
export const useMcpStatus = (name: Mcp.McpServerName, asks: boolean) => useQuery({ ...statusOf(name), enabled: asks });
/** Those of several, in their order. */
export const useMcpStatuses = (names: ReadonlyArray<Mcp.McpServerName>, asks: (name: Mcp.McpServerName) => boolean) =>
  useQueries({ queries: names.map((name) => ({ ...statusOf(name), enabled: asks(name) })) });

export const tryMcpServer = (server: TryMcpServer) => orAway(loft["mcp.try"](server));

/** What a server that is there wants of who signs in. Asked each time: it may have changed. */
export const useMcpTrial = ({ name, at }: Mcp.McpServer) =>
  useQuery({
    queryKey: ["mcpTrial", name, placeOf(at)],
    queryFn: () => answered(tryMcpServer({ name, at })),
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
  });

export const useCreateMcpServer = () =>
  useChange((server: Mcp.CreateMcpServer) => loft["mcp.create"](server), {
    reads: [KEYS.mcpServers, KEYS.mcpStatus, KEYS.secrets],
  });

export const useSaveMcpServer = () =>
  useChange((server: Mcp.SaveMcpServer & { readonly name: Mcp.McpServerName }) => loft["mcp.save"](server), {
    reads: [KEYS.mcpServers, KEYS.mcpStatus, KEYS.secrets],
  });

export const useRemoveMcpServer = () =>
  useChange((name: Mcp.McpServerName) => loft["mcp.remove"]({ name }), {
    reads: [KEYS.mcpServers, KEYS.mcpStatus, KEYS.secrets],
  });

/** Those that files in the folders of a project name. The files are read as somebody looks. */
export const useFoundServers = (projectId: ProjectId) =>
  useQuery({
    queryKey: [...KEYS.mcpFound, projectId],
    queryFn: () => ask(loft["mcp.found"]({ projectId })),
    retry: false,
  });

export const useAnswerFoundServers = () =>
  useChange((said: AnswerFoundServers) => loft["mcp.answerFound"](said), {
    reads: [KEYS.mcpFound, KEYS.mcpServers, KEYS.equipment, KEYS.projects],
  });

/** Leaves the app for the page to sign in on, which leads back to the settings. */
export const signInToMcpServer = (name: Mcp.McpServerName, asClient: Mcp.McpClient | null, isWanted: () => boolean) =>
  goToSignIn(
    "mcp",
    (from) =>
      Effect.map(
        orUnread(client.signIns.mcpServer({ params: { name }, payload: { client: asClient, ...from } })),
        (page) => ({ page, leadsBack: true }),
      ),
    isWanted,
  );
