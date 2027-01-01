/**
 * The routes that answer without credentials; every other one is closed, also one that is added later. This is the only
 * place that opens one, by the method and the path it is registered with, such as `"POST /api/hooks/:name"`.
 *
 * - `ownPages`: for the app before anybody is signed in. Pages of other sites are refused, as everywhere.
 * - `apps`: the same for an app that is no page. All pages are refused, our own too.
 * - `anywhere`: for outside services, such as webhooks, or an OAuth provider that sends the browser back. The route must
 *   find out itself whom it is asked by: by a signature, or a `state` that it gave out. A browser that comes from
 *   another site does not bring the session's cookie.
 * - `everybody`: says the same to all, and nothing about this Loft. Nobody is asked who they are, nor by which address
 *   they came: what looks after containers knows only their own.
 *
 * What is sent to one is limited to `OPEN_BODY`, unless the route says otherwise with `MaxBodySize`.
 */
export const OPEN_ROUTES: ReadonlyMap<string, "ownPages" | "apps" | "anywhere" | "everybody"> = new Map([
  ["GET /api/auth", "ownPages"],
  ["POST /api/auth/setup", "ownPages"],
  ["POST /api/auth/sign-in", "ownPages"],
  ["POST /api/auth/sign-in/app", "apps"],
  // By a secret that is good for once, and that only who can write in the data folder has: `ownSignIn.ts`.
  ["POST /api/auth/sign-in/here", "ownPages"],
  ["POST /api/auth/challenge", "ownPages"],
  ["POST /api/auth/sign-in/passkey", "ownPages"],
  // By a `state` it gave out, and a cookie of the browser it gave it to: `McpSignIns.finish`.
  ["GET /api/mcp/callback", "anywhere"],
  // Says who we are, which is no secret.
  ["GET /api/mcp/client", "anywhere"],
  // As that of MCP servers: `Connections.finish`.
  ["GET /api/connections/callback", "anywhere"],
  // An MCP server's events. Its signature is checked with the secret of the subscription that the key names.
  ["POST /api/hooks/events/:key", "anywhere"],
  // An address of a plugin, whose key is a secret: `OPEN_HOOKS` has their names. What a request has to show beside it, the
  // plugin says and `plugins/hooks.ts` checks.
  ["POST /api/hooks/:name/:key", "anywhere"],
  // How a program finds out how to sign in, which is no secret.
  ["GET /.well-known/oauth-protected-resource", "anywhere"],
  ["GET /.well-known/oauth-protected-resource/mcp", "anywhere"],
  ["GET /.well-known/oauth-authorization-server", "anywhere"],
  // Gives an ID and keeps nothing. What a program gets by it, a person decides: `ProgramSignIns`.
  ["POST /oauth/register", "anywhere"],
  // Somebody's own computer calls. It signs with its key, and one that nobody has allowed gets nothing: `ComputerLinks`.
  ["GET /api/link", "anywhere"],
  // A script that gets Loft Link and brings the word that is in its address. What the word is good for: `ComputerLinks.invite`.
  ["GET /link/:word", "anywhere"],
  ["GET /link/windows/:word", "anywhere"],
  // The same for a program of a plugin, with a word that the plugin has given out.
  ["GET /link/:program/:word", "anywhere"],
  ["GET /link/windows/:program/:word", "anywhere"],
  // A program of a plugin calls. It shows the plugin itself who it is: `Programs` of the contract.
  ["GET /api/program/:program", "anywhere"],
  // By a code or a token that is good for once, and what only the program knows that began: `ProgramSignIns.exchange`.
  ["POST /oauth/token", "anywhere"],
  // The program `loft` waits there for a person to let it in, and gets nothing before: `ProgramSignIns.wait`.
  ["POST /oauth/device", "anywhere"],
  // Ends the access of who brings a token of it.
  ["POST /oauth/revoke", "anywhere"],
  ["GET /api/health", "everybody"],
  // Loft Link and other programs, as `LOFT_LINK_DIR` has them.
  ["GET /link/files/:name", "everybody"],
  // The files of the app, from `LOFT_WEB_DIR`.
  ["GET /*", "everybody"],
  // The documentation of this version, which is among them.
  ["GET /docs", "everybody"],
  ["GET /docs/*", "everybody"],
  // The parts of plugins without `LOFT_WEB_DIR`, as with Vite in development.
  ["GET /assets/:part", "everybody"],
  // The same without `LOFT_WEB_DIR`: takes away the worker of an app that was here.
  ["GET /sw.js", "everybody"],
]);

/**
 * The names under `/api/hooks/` that plugins answer to, each with the ID of the one that may. No other plugin gets one,
 * and nothing answers to a name that is not here.
 */
export const OPEN_HOOKS: ReadonlyMap<string, string> = new Map([
  // Runs an automation, whose key is in the address.
  ["run", "automation"],
  // What Slack tells of a workspace, whose key is in the address. Each request is signed, with its time.
  ["slack", "slack"],
]);

/**
 * All that an access with limits gets to; every other route is closed to it. What it may ask for over RPC is in
 * `outside/openRequests.ts`, and what tools it has as an MCP client in `outside/outsideTools.ts`.
 */
export const OUTSIDE_ROUTES: ReadonlySet<string> = new Set([
  "GET /api/rpc",
  "POST /api/rpc",
  "POST /mcp",
  "GET /mcp",
  "DELETE /mcp",
  // Who it is, for the program `loft`.
  "GET /api/cli",
  // What it gets to there goes by its level: `entersEnvironment`.
  "GET /api/cli/environments",
  "GET /api/cli/ssh/:environment",
]);
