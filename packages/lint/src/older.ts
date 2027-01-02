/**
 * Files that were there before `makers-by-fn` and `services-by-name`, which pass over them. The lists only get shorter:
 * `pnpm check` refuses a file that `master` does not have in them, and the rules one that has nothing left to mend.
 *
 * `node packages/ci/src/services/main.ts <files>` mends most of it, and takes them out.
 */

/** `makers-by-fn` */
export const OLDER_MAKERS: ReadonlySet<string> = new Set([
  "packages/client/src/connection/kept.ts",
  "packages/server/src/rpc/sharedConnection.ts",
  "plugins/pi/src/server/initialHistory.ts",
]);

/** `services-by-name`, and `effect-fn-opportunity` of Effect. */
export const OLDER_SERVICES: ReadonlySet<string> = new Set([
  "packages/desktop/src/ComingBackLive.ts",
  "packages/server/src/adapters/NodeCertificates.ts",
  "packages/server/src/agent/LiveThreadsLive.ts",
  "packages/server/src/agent/threadPlugins.ts",
  "packages/server/src/binary/service.ts",
  "packages/server/src/cluster/transport.ts",
  "packages/server/src/engines/EngineSessionsLive.ts",
  "packages/server/src/environments/EnvironmentConnectionsLive.ts",
  "packages/server/src/folders/FoldersLive.ts",
  "packages/server/src/history/ItemStoreLive.ts",
  "packages/server/src/history/ThreadInboxLive.ts",
  "packages/server/src/machines/MachinesLive.ts",
  "packages/server/src/projects/ProjectsLive.ts",
  "packages/server/src/providers/HarnessesLive.ts",
  "packages/server/src/providers/ProvidersLive.ts",
  "packages/server/src/rpc/serveRpcs.ts",
  "packages/server/src/rpc/sharedConnection.ts",
  "packages/server/src/site/SiteLive.ts",
  "packages/server/src/skills/SkillsLive.ts",
  "packages/server/src/threads/ThreadsLive.ts",
  "plugins/coding/src/server/LinkStoreLive.ts",
  "plugins/coding/src/server/LinksLive.ts",
  "plugins/contacts/src/server/ContactsLive.ts",
  "plugins/microsandbox/src/server/Runtimes.ts",
  "plugins/microsandbox/src/server/messagePack.ts",
  "plugins/microsandbox/src/server/routeServers.ts",
  "plugins/portal/src/server/PortalsLive.ts",
  "plugins/slack/src/server/WorkspaceStoreLive.ts",
  "plugins/telegram/src/server/BotStoreLive.ts",
]);
