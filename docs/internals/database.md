# Database

How Loft reads and writes its tables, changes them, and hears that something changed. It works the same on PostgreSQL and on PGlite, which is PostgreSQL inside Loft's own process.

## Stores

A table belongs to one store. For providers of models:

| File                             | Has                        |
| -------------------------------- | -------------------------- |
| `providers/ProviderStore.ts`     | what can be asked          |
| `providers/ProviderStoreLive.ts` | the SQL                    |
| `providers/ProvidersLive.ts`     | the rules, without any SQL |

A small service may keep its few statements itself. Nobody writes to the tables of another store.

**Reading**

- Rows are read by a schema: ``sql`…`.pipe(rows(StoredProvider))``. `sql<Row>` only claims what a row is, and lint refuses it.
- Compare IDs as they are: `id = ${uuid(id)}`. With `id::text = …`, PostgreSQL finds no index and reads the whole table.
- The schema of a row has no limits of size or number. A limit that is lowered later must not lock a person out of their own data.
- A list that work depends on, such as a queue, uses `makeFitting`. It leaves out a row that can't be read and logs its ID, so one bad row doesn't stop everything. Never take a row that was left out for one that doesn't exist.

**Writing**

- Several statements go into `sql.withTransaction`. The store passes errors on and tries nothing again, because only the outermost transaction can.
- Rules use `asked(store.all)` for one question, and `atomically` for what belongs together. Both turn an outage into `DatabaseAway`, and `atomically` also retries conflicts.
- If you ask somebody else between reading and writing, read again under a lock. The row may have changed.
- `DatabaseAway` goes as far as somebody can do something about it. Loops in the background use `throughOutages`, `keepLooking` or `makeDueRows`, which outlast it.

**The time** comes from `Clock`, never from the database, so a test can turn it. Turn it by hours or days, not by years: the connections have timers, and it goes through all of them.

- Write `${yield* now}` into the statement, with `now` of `@loft/database/time`. What belongs together gets the same time: `const time = yield* now`, and then `${time}`. `timeOf(milliseconds)` is for a time that you have.
- Rows of the same millisecond keep the order in which they came, also where a test's clock stands still: `now` counts on by a microsecond.
- Say the time when you insert. No column has a default for it, but `notices.noted_at`, which triggers write.
- What only one server at a time holds, such as a thread or a socket, goes by the time of the database: `databaseNow`. Other servers look whether it is still held, and the clocks of two machines may differ. Set and compare such a column with nothing else. The tables of what is to be told by notifications do the same, as triggers write them.
- Programs outside hear of ended turns a second late, so that they miss none. The clocks of two servers may therefore not differ by more than that.

**Many plugins, one trip.** Every message asks each plugin what it has. `together` joins their questions into one statement, and `Moment` answers the same question once per message. Whether something is _allowed_ is never answered from there. `turnCost.test.ts` counts the statements of a plain message.

## Migrations

A migration is a file in `packages/server/src/database/migrations`, or an entry in a plugin's `migrations.ts`. Each one runs once, in the order of the numbers. Numbers may have gaps, so branches can be merged as they are ready.

**A migration never changes once it is in `master`.** It has run in databases of people, and doesn't run there again. So each change of a table is a new one behind the others, and converts the rows that are there. It imports nothing that may change, which lint holds.

`frozenMigrations.test.ts` has a line for each in `support/frozenMigrations.ts`, by what it says to the database. It fails if one says something else, and tells the line of a new one. It also brings a database with rows to the newest tables, and compares them with those of a new database.

**It runs beside the old server** on PostgreSQL, all that is lacking in one transaction. So keep it quick: what it has changed is locked until the end, and the launcher gives a new version two minutes. If the old server is in the way for longer than 0.7 seconds, all of it begins again, for about a minute. If it fails, the database is as it was, and the new server doesn't start.

**It only adds.** During an update, two versions work on the same database, and a person may go back to the older one. So:

- Don't drop, rename or retype a column. A new one may be null, or has a default.
- Add no rule that the older version might break: no check, `NOT NULL` or unique index on existing columns.
- Add no new word to a column that the older version reads by a fixed list. It would lose the whole list for one row. No test sees this. Write a word it knows, and put the new one into a new column.
- To move something, write both places for one version. The next one stops writing the old place, and a later migration drops it. From the first stable release, each of these steps needs [a minor version](releasing.md#compatibility) of its own.

`addingMigrations.test.ts` compares each step with its predecessor as well as the final tables with the baseline. A column added after the baseline can itself be dropped or made stricter later. `UNUSED_SINCE` records a published version that stopped using something. `EXISTING_WRITERS` covers a different case: an existing writer already satisfies the new rule. Check the actual writer before recording either.

A migration that takes something away needs the older server gone (`takingAway` in `Database.ts`, or `tables.takingAway` on a `ServerPlugin` in `Tables.ts`). The new one refuses to run it while another server listens on the database: [Updates](../server/updates.md#another-server-works-on-this-database).

## One-shot upgrade and cleanup tasks

Data conversions that need server services — such as `Secrets` or `Keychain`, which SQL alone cannot reach — run through `runUpgrades` in `upgrades.ts` and are recorded in `applied_upgrades (id, kind, applied_at)`.

- **`kind: "upgrade"`** runs once on startup, records completion atomically in `applied_upgrades`, and is skipped on all subsequent startups without rescanning tables. Tasks must be safe to retry if interrupted before commit.
- **`kind: "cleanup"`** runs once only when no other server uses the database (`isAlone`), then records completion in `applied_upgrades`. While another server is active during a rolling update, it is deferred without failing startup.
- **Namespaces:** core tasks are recorded as `core:<name>` (registered in `coreUpgrades` of `Database.ts`, such as `core:seal-calls`); plugin tasks are declared on `ServerPlugin.upgrades`, run in `pluginHost.ts` after plugin migrations with full `ServerServices`, and are recorded as `plugin:<id>:<name>`.

Deferred cleanup is tried on a later startup, not when a listener disconnects. Being alone now does not prevent an older writer from coming back. Use `takingAway` for incompatible SQL changes. The automatic PGlite copy checks for pending SQL migrations, not pending tasks alone.

`core:reseal-legacy-v2` checks even databases marked by the first converter. It binds workspace keys and converts flat OAuth values, preserving unknown shapes. Only counts of skipped rows go in the warning. A marker says the pass ran, not that every value could be opened. Keep the original marker for rollback. The last flat writer was `3109037`; retiring the converter requires a conversion path for every supported database **and backup**, not just the passage of a release date.

## Boundary compatibility shims

Until the first stable release, write nothing for an older Loft that comes back to a database: [nightlies have no guarantees](../server/compatibility.md#nightlies). Reading what published versions have saved stays wanted, and that is what `compat` marks.

Rolling-update decoders and dual-read adapters stay strictly at boundaries (stores, schemas, RPCs, routers, or one-shot upgrade tasks — organized in `compat/` modules when a subsystem needs more than one), never as `if (isLegacy)` branches inside business services.

Mark each temporary boundary shim with `compat({ since, kind, description, removeWhen }, shim)` from `Compat.ts` (`@loft/utils/Compat`). `git grep -A8 "compat("` lists them. What migrations took away all the same is in `UNUSED_SINCE` and `EXISTING_WRITERS` of `addingMigrations.test.ts`. Neither finds unmarked reads or proves that an adapter is safe to remove.

Check the [upgrade path](../server/compatibility.md) separately from rolling operation and rollback. Test a direct upgrade, a new database and a restart. In particular:

- The last nightly needing the literal coding link key (`3109037`) cannot run past core 0029. Both `0ee80d6` and `a615ff5` insert with untargeted `ON CONFLICT`, so the index on `lower(repository)` suffices. By contrast `a615ff5` still clears `hosts.jump_id` when deleting an SSH host. Keep that column until a published writer no longer touches it and incompatible writers cannot run alongside or return.
- What [connects to Loft](releasing.md#compatibility) is separate. External APIs such as MCP and GitHub have their own compatibility rules.
- Old messages, access marks and sign-ins may never acquire capture IDs, a source thread or known scopes. Don't invent authorship or permissions. A command in a disconnected environment can still need its saved credential settings when it resumes. Keep its missing-field defaults until all such commands have finished or been converted.

## Try old data

Before a stricter schema goes in, read a copy of real data with it:

```sh
LOFT_DATA_DIR=/a/copy pnpm check-rows
```

It brings the copy up to this version, and names each table with a row that can't be read. It only knows the stores in `rowCheck.ts`, so add a new one there. Never use the folder of a server that runs.

## How changes are heard

Nothing polls. Each table in `watchedTables.ts` has a trigger that sends `NOTIFY` with a topic, and the app reads the lists of that topic again. For threads and projects, which are many, it hears which rows. So whoever writes doesn't have to think of it, and changes by another server are heard, too.

A new list in the app needs its table there, with the columns that nobody sees. Think of those that are written while agents work: each write that is told has every open app read the lists again.

Servers also tell each other what they need through the database, with a table as the truth. A lost signal does no harm: each service also looks by itself from time to time, mostly within a minute.

## PGlite

PGlite has none of PostgreSQL's background processes, so Loft does their work:

- After 32 MB of changes, it makes a checkpoint and has the disk keep what was written. Otherwise the log would grow without end, and a power failure would lose data. About 50 MB of log are normal under load.
- Once a day, while no agent works, it frees the room of deleted rows. This stops everything for about a second per 300 MB.

Before a migration, it keeps a copy: [Backup](../server/backup.md).

Only one process can open it. So an update stops the old server first.

## Secrets

The [key](credentials.md#where-they-are) that `secrets.key` holds or points to encrypts everything secret: credentials, keys of files, secrets of plugins. `keychain/sealed.ts` lists every column that has such bytes, and a test fails for one that isn't listed.
