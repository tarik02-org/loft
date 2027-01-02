# Development

How to run Loft from a checkout, check a change, and build what is given out. The rules for a change are in [AGENTS.md](../../AGENTS.md).

## Set up

[mise](https://mise.jdx.dev) installs the tools from `mise.toml`. Then:

```sh
pnpm install
LOFT_DEMO=true pnpm dev   # http://localhost:4401, with the server on 4400
```

No database has to run: Loft uses PGlite in `.data`. The first start logs a link that sets the password.

With `LOFT_DEMO`, a stand-in plays the model and costs nothing:

| Write                  | It                                                 |
| ---------------------- | -------------------------------------------------- |
| `$ ls /`, `@name $ ls` | runs a command, in the workspace or an environment |
| `& task` on a line     | gives the task to a subagent                       |
| `! tool {json}`        | calls any tool                                     |
| `?`                    | answers with everything the model was given        |

As it is deployed, with one server and the built app: `cp .env.example .env`, `pnpm build`, `pnpm start`, and open http://localhost:4400.

A server you start by hand needs a `LOFT_DATA_DIR` and `LOFT_PORT` of its own. `.data` may be somebody's Loft.

## Show it through a portal

To let somebody try your Loft from a sandbox, open a [portal](../guide/browsers.md#show-a-page-to-others) to its port first. Then start it with the address of the portal, or it refuses to sign anybody in:

```sh
LOFT_ORIGIN=https://launches-kxwpt.pages.example.com pnpm start
```

The link in its log leads there.

## Check

```sh
pnpm check       # format, lint, links in the docs, workflows
pnpm typecheck
pnpm test        # what needs no database
```

Run both `check` and `typecheck`: each finds what the other misses. `typecheck` is [tsrs](https://github.com/oxc-project/tsrs), a port of TypeScript's compiler that is several times faster. The `typescript` package is only the parser of what rewrites services in `packages/ci`; it does not run the workspace typecheck. [Writing tests](testing.md) has the tests that need a database.

**In an editor**, `tsrs` is the language server too. In VS Code with the TypeScript 7 extension, set `js/ts.tsdk.path` to `./node_modules/tsrs/tsdk`, in your own settings. An editor that starts a command takes `pnpm exec effect-tsgo tsrs --lsp --stdio`, which also shows the parts of an effect's type on hover, and brings a `tsrs` of its own. Effect's rules are only in `pnpm check`, whichever you take.

`pnpm check` also reads the docs. It fails for a link that leads nowhere, and for a source or document in backticks that doesn't exist.

## Show an agent a part of the app

The plugin **Element picker** adds whatever you point at to your message. It's off until you turn it on in **Settings → Plugins**. `Mod+Alt+P` starts it on any page, and so does a button under a thread's message field. Menus and dialogs stay open, so you can pick a part of them, too.

The agent gets the components around the element with their files and lines, its HTML and styles, what a screen reader says of it, and a picture. A built page has no names and lines, so `plugins/picker/src/web/places.ts` finds them in the source maps.

What is written in fields and what looks like a token is left out of the text. Of the props of components, it has numbers, switches and IDs, and only those texts that name something or say how it looks: a password may be in any other. The picture shows what you see.

## How code is written

**What runs in Node is Effect throughout**, and lint holds that: no `async`, no `new Promise`, no plain `JSON`, `Date`, `fetch`, timers or `process.env`.

- If Effect has no service for something, we write one without a word of Node in it. Its layer is in a folder `adapters`, or a file that begins with `Node`.
- What makes a service is a function, and the service is put together of names. Each of its functions is declared before that:

  ```ts
  export const makeAttemptStore = Effect.fn("makeAttemptStore")(function* () {
    const sql = yield* SqlClient.SqlClient;

    const change = Effect.fn("AttemptStore.change")(function* (id: AttemptId) { … });
    const forget = Effect.fn("AttemptStore.forget")((id: AttemptId) => sql`…`);

    return AttemptStore.of({ change, forget });
  });
  ```

  `packages/lint/src/makersByFn.ts` and `packages/lint/src/servicesByName.ts` hold that, but for tests and what stands in for a service there. Tables of handlers, as `ThreadRpcs.of`, stay as they are, and who wraps a service of a library may spread the rest of it. Lint sees an effect only where it is written out, so a plain function that calls another one for its effect is left to you.

- `Effect.fn` with a name makes a span for each call, which takes some 4 µs: right for whatever asks a database, another machine or a model. `Effect.fnUntraced` is for what runs for each item of a list, each piece of a stream or each tick, for what only waits or goes on as long as a connection, and for what only hands on to a function that has a span.
- If a library wants a promise, one place runs the effect for it, such as `toSdk` in `@loft/mcp`.
- Decoders and encoders are made once, at the top of a module. `packages/lint/src/schemaOnce.ts` holds that.
- Use `catchReason` or `catchReasons` for a nested `reason._tag`, and `catchTag` or `catchTags` for the error itself. Do not catch a whole error only to fail again with it for the other reasons. `taggedReason` from `@loft/utils/Reason` gives a string on the wire a tag in memory. Use `tapError` for a side effect that leaves the failure alone.
- A predicate in `catchIf` does not check that the tag belongs to the channel. Keep it only where neither tag can express the distinction, and say why with `// BOUNDARY: …` on the preceding line. Where a whole channel is meant (an untyped SDK or a supervised worker, for example), say why with `// BOUNDARY: …` on the line before `mapError`, `catch`, `catchCause` or `ignoreCause`. A mapper must still read the error. Explain too when a rejected promise or a failed RPC may immediately be ignored, become `None` or end the scope as a defect.
- Decode unknown inputs, match the tag of decoded values, and declare a local cause on the error that carries it, outside the wire schema. If the declarations of a library force an assertion, say what makes it safe with `// SAFETY: …` immediately above it.
- The statuses of an answer are told apart by `HttpClientResponse.matchStatus`, or by `filterStatusOk` and `filterStatus` where all others are a failure. `packages/lint/src/statusesByMatch.ts` holds that for Effect's client. What has only a number, such as an error, an SDK or a `fetch` of the browser, is compared as it is, and `response.ok` stands for all that went well.
- Addresses are made with `UrlPath.make`, which encodes each value in them, and `PercentCode` has the codes. `packages/lint/src/addressesByUrlPath.ts` sees an address by its scheme, by its query, or by who takes it. A text with slashes may as well be a file, so what is none of these is left to you.
- What must be a shell script, because it runs where nothing of Loft is, is a `.sh` file beside the module that imports its text.

**In the app**, React and its queries want promises, so one may be handed on, as with `import()` for a part that comes later. Nobody waits for one with `await`: lint refuses `async` there too.

- One runtime runs the effects: `useFork` while a component is there, `useStart` for what a person starts, and the scope of `openApp` for the rest. The few files that call `Effect.run…` themselves are named in `packages/lint/src/runsByName.ts`, each with its reason.
- Lint refuses an effect that is made and never run, also behind `void` or as the answer of a callback that nobody takes. For a promise that nobody waits for, there is `unheard`.

**The React Compiler** remembers what components draw, so write no `useMemo`, `useCallback` or `memo` for speed. Keep to these:

- No `Effect.gen` in a component or hook. The compiler skips those silently, and `compiler.test.ts` in the app fails.
- A component given to a function, as in `inDock(() => …)`, isn't compiled. A hook that only makes functions needs `"use memo"`.
- Read what changes by itself, such as the dock, the time or `document.hidden`, through a hook that subscribes, or in an event.
- For a live counter, use `useNowSecond` of `@loft/ui/useNow`. It shares one timer, separate from the slower one for `useNow` and `useToday`. For seconds left to a deadline, `useCountdown` shares one timer aligned to the next change. For repeated work use an Effect schedule instead. `sharedIntervals` catches intervals and self-scheduling timeouts.

## Tools for agents

Loft's own tools are made with `Tool.own`. Their names, and the arguments that others read, are in `domain/src/OwnTool.ts`. The app has a look for each in `toolLooks.ts`. The types ask for both.

Fail with `Tool.failed` and words the agent can act on.

## Logs

Use Effect's own: `Effect.logWarning("A host does not answer", { host, error })`. The message is a fixed text, so Diagnostics can count it. What varies is a field, and an error is given whole as `error`. Never log a message, a prompt or a secret. Whoever opens a new kind of secret tells `KnownSecrets`, which hides it everywhere.

Spans have only the attributes in `telemetry/spans.ts`, because Effect would add whole headers and statements.

## Rust

`crates/` is a Cargo workspace with its own `mise.toml`.

| Crate              | Is                                                                 |
| ------------------ | ------------------------------------------------------------------ |
| `cli`              | the program `loft`, with [Loft Link](loft-link.md)                 |
| `microsandbox`     | the program on a [server for sandboxes](environments.md#sandboxes) |
| `resident`         | what both share: calling Loft, keys, being a service, updating     |
| `sandbox`          | closes a program in, on each system                                |
| `rpc`, `rpc-build` | answer Effect's RPC from Rust                                      |

What Loft asks of Loft Microsandbox is `plugins/microsandbox/src/ProgramRpcs.ts`. `pnpm protocol` writes it down as `protocol.json`, and Cargo makes the types from that. `pnpm check` fails if the file is out of date.

`mbx` in place of `cargo` reuses what other checkouts have compiled. After a change to `Cargo.lock`, write the notices anew, in `crates/cli` and `crates/microsandbox`:

```sh
cargo about generate --locked --fail about.hbs --output-file THIRD_PARTY_NOTICES.json
```

## CI

`ci.yml` runs for each pull request, also a draft, and for each push to `master`: format, lint, types, all tests but the slow ones, those with a database too, and the bundle, the single file and the image, which are started. Only [nightly.yml](releasing.md#how-a-nightly-comes-about) publishes nightlies, and [edge.yml](releasing.md#how-an-edge-build-comes-about) the Edge channel. **passed** is the one check that a pull request needs.

`rust.yml` runs on Linux, macOS and Windows for changes in `crates` or to the TypeScript client and protocol of Loft Microsandbox. On Windows, that's only lint and the tests beside the code so far.

It all runs on GitHub's own machines, mostly on arm, where they're faster. A pull request from a fork waits for a yes before it runs, and has no secrets.

**What is kept from one run to the next** are the tools of mise, the modules that Vitest has compiled, and with `mbx` what Rust has for its tests. Only `master` keeps the last two, and pull requests read them: GitHub has room for 10 GB, and deletes what was not used for longest, [the signed programs](releasing.md#how-an-edge-build-comes-about) too. So what Rust has, which is half of that, is kept anew only when a dependency changes. Packages aren't: to get them from npm takes as long as from GitHub's cache.

## Programs that tests need

Some tests run a real program: Claude Agent, OpenCode, Antigravity, `sshd`, `sops`, `gpg`. Without it they are skipped here, but never in CI. `pnpm install-claude` gets the largest, over 300 MB.

## Add a dependency

It goes into the [bundle](releasing.md#the-bundle) by itself. If it opens files of its own, they are missing there, and you only notice when they're needed. Have `packages/server/build/bundle.ts` copy them, and try that part from a copy of the bundle outside the repository. Loft uses no native add-ons.

**Its license** is noted by the build itself, with all texts the package has. The build fails for one without a license, or with one that isn't in `packages/plugin-build/src/notices.ts`. Add by hand only what no package tells, to `THIRD_PARTY_NOTICES.json` at the top of the repository: code you copied, and what is inside WebAssembly. If only a style sheet imports a package, name it in the `vite.config.ts` of the app.
