# Working on Loft

Loft is one server that keeps threads, runs their agents and reaches the environments they work in, for one person. This page has what you would not do by yourself.

- **Before you change a part**, read its page in `docs/`, listed in [docs/README.md](docs/README.md): what it does, and why it is made so.
- **Before you name anything or write a text**, read [CONTEXT.md](CONTEXT.md): one name for each thing, and how texts sound.

## What to make

- **The smallest form of what was asked for.** An extra setting, limit, warning or special case needs the owner's word, and so does another order of the app.
- **The cause, not the symptom.** A test or a lint rule in your way is usually right.
- **A library** before a parser, protocol, client or command line of your own.
- **Security is clear borders and rules.** Plugins are trusted, and rare attacks get no guards of their own.
- **Nightlies upgrade directly.** Keep published databases readable, including saved JSON and unfinished work. [Migrations in `master` never change](docs/internals/database.md#migrations). [Mark what reads older data, and say when it can go](docs/internals/database.md#boundary-compatibility-shims). Until the first stable release, write nothing for an older Loft that comes back. Leave protocol and plugin contract numbers alone. Before you change what a protocol, the plugin contract or the desktop shell says, read [Compatibility](docs/internals/releasing.md#compatibility).

## Code

- **All of Node is Effect 4**, with builds, CI and tests. Lint refuses the rest, so open a service nearby and write yours like it.
- **A service is put together of names**: `make…` is an `Effect.fn`, and so is each `const change = Effect.fn("Store.change")(…)` before its `return Store.of({ change, forget })`. [Older files](docs/internals/development.md#how-code-is-written) are not like that yet.
- **A type assertion has a `SAFETY` comment** that says why it holds.
- **What a schema decodes is told apart by `_tag`**, which `Schema.tagDefaultOmit` adds where the data has none. `"field" in value` is for types that are not ours.
- **Comments say why**: a reason, a limit, a way not taken. Short, literal English.

## The app

- **A text is there because someone has to decide or do something.** That all is well, or how it works inside, is not said.
- **Nothing shifts.** News comes as a toast or an overlay, a busy dialog stays with its button loading, and a dragged item's empty place moves at once.
- **Draw with `@loft/ui`**: `Select` for `<select>`, `Tip` for `title`.
- **What grows with what a person has** (repositories, projects, people, labels, models, zones) is chosen in a list with a search. Where several make sense, one can choose several.
- **Look at it in a browser** before you say it is done: wide and as a phone, light and dark. After a change to the build, the page or how plugins load, look at the built app, signed in. Green tests have never seen the page.

## Tests

- **[Writing tests](docs/internals/testing.md)** says which are worth it, on which level, and how to wait without a clock.
- **See each one red first**, for the reason you mean.
- **Real services are never reached**, not even with a made-up key: a stand-in answers. A server you start by hand gets `LOFT_MODELS_DEV_URL=off`, and a `LOFT_DATA_DIR` and port of its own.
- **Some changes need a line in a test elsewhere.** A migration needs `addingMigrations.test.ts` and its line for `frozenMigrations.test.ts`, a new place for credentials `secretList.test.ts`, and more work per message `turnCost.test.ts`.

## Safety

- **`.data` is somebody's Loft.** Never read it or write there. Old data is tried on [a copy](docs/internals/database.md#try-old-data).
- **The value of a secret** never gets into an item, a draft, a log, an error or a stored answer.
- **End only processes that you started**, by number, after a look at the command.

## Pull requests

1. Branch from `origin/master` in a worktree of its own. One pull request is about one thing.
2. Commits and titles are short and in lower case, and name no agent's program. **Start a pull request title with a verb in the English imperative** (`a`–`z`): `make changed files subtle and clickable`. At most 100 characters, without a prefix (`feat:`, `fix:`, `WIP:`) or a final period.
3. `pnpm check` and `pnpm typecheck` both pass: each finds what the other misses.
4. Docs change with the code they are about. `.changeset` stays as it is [until the first release](docs/internals/releasing.md#versions-and-changelogs).
5. Pictures go into the pull request, not into the repository. `docs/images/` is the exception, for those that a command makes.
6. **Another model reads it**, once the checks are green and before you report, for one round. [Reviews](docs/internals/reviews.md) says which model, and which findings are worth mending.
7. Say plainly what you have not tried.
