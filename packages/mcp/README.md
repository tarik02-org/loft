# @loft/mcp

A client for MCP servers as Effects, over the official `@modelcontextprotocol/client`, and what Loft needs to be a server itself. Nothing of that SDK leaves the package: no promise, no zod, no type.

It speaks the protocol of 2026-07-28 and those of 2025, and finds out by itself which one a server has.

## A call

```ts
const program = Effect.gen(function* () {
  const connection = yield* connectHttp({ name: "tracker", url: "https://mcp.example.com/" });
  const { tools } = yield* connection.tools;
  const outcome = yield* connection.callTool("get_issue", { id: 7 }, { callId: "call-1" });
  return { tools, outcome };
}).pipe(Effect.scoped);
```

`connection.changes` says which list to read again. Interrupting a call cancels it on the server. After `McpUnreachable`, connect anew. With the reason `Ended`, the server did not take the request, so it can be made again.

## When the server asks something

- **A server of 2026-07-28** ends the call with `InputRequired`. Store `waiting` with the call, ask the person, and make the same call again with `answered`, even days later in another process. It may ask again.
- **A server of 2025** asks while the call is open, so the call has to stay. `onAsk` of the connection answers, and gets the IDs of all calls that run, as these servers don't say which one asks. Without `onAsk`, the answer is no.

## Signing in

A connection that needs it fails with `McpSignInNeeded`. `startSignIn` gives the address to open and a `signIn` to store. `finishSignIn` makes a grant of what the browser brings back. `authorizeWith` uses it.

- `signIn` and the grant hold secrets.
- **All connections with a grant must share one store**, so that a token is renewed once.
- If a server wants more scopes, a call fails with the reason `Scope`. Start again with `previous: grant`.

## Events

`connection.events.subscribe` is a stream of `Started`, `Event`, `Position` and `Gap`. `Position` comes after the events it covers, so store the cursor then. After a restart an event may come twice, with the same `id`.

`makeWebhooks` does the same by webhook. A server is told that an event was taken only after `deliver` succeeded.

## What is not trusted

- **Addresses.** Only public ones with `https`, checked as each connection opens, so neither redirects nor DNS lead around it. `privateHosts` names the exceptions. On Bun 1.5, a request to any other name goes to the first public address found for the name, without a proxy or a retry at another address. TLS still checks the name.
- **Sizes and times.** `McpLimits` has them.
- **Names.** Hidden characters are taken out. A tool whose own name has some is in `leftOut`. Names are unique within a server only: `toolSlug(server, tool)` makes one for a model.
- **Everything else** is the server's word: results, instructions, hints about effects, schemas. Output schemas aren't checked, as a hostile pattern could stop the process.
