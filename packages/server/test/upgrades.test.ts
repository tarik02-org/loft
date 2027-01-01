// @module-tag database
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { NotAlone } from "@loft/database/migrating";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { DuplicateUpgrade, listAppliedUpgrades, runUpgrades } from "@loft/database/upgrades";
import { PluginId } from "@loft/domain/Plugin";
import { runPlugins } from "@loft/plugin/host/runPlugins";
import { Keychain } from "@loft/plugin/server/Keychain";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { expect, it } from "@effect/vitest";

import { InstanceNamesLive } from "../src/catalog/InstanceNamesLive.ts";
import { Changes } from "../src/changes/Changes.ts";
import { ChangesLive } from "../src/changes/ChangesLive.ts";
import { listenTo } from "../src/changes/listen.ts";
import { CHANNEL } from "../src/changes/watchedTables.ts";
import { isAloneBeside } from "../src/database/Database.ts";
import { ItemStoreLive } from "../src/history/ItemStoreLive.ts";
import { SessionStoreLive } from "../src/history/SessionStoreLive.ts";
import { NotificationStoreLive } from "../src/notifications/NotificationStoreLive.ts";
import { erase } from "../src/plugins/erase.ts";
import { makePluginHost } from "../src/plugins/pluginHost.ts";
import { makePlugins } from "../src/plugins/PluginsLive.ts";
import { PluginStoreLive } from "../src/plugins/PluginStoreLive.ts";
import { AllUpdatesLive } from "../src/updates/AllUpdatesLive.ts";
import { OPEN_HOOKS } from "../src/site/openRoutes.ts";
import { TerminalStoreLive } from "../src/terminals/TerminalStoreLive.ts";
import { HappeningStoreLive } from "../src/threads/HappeningStoreLive.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

const PluginHostStores = Layer.mergeAll(
  AllUpdatesLive,
  FetchHttpClient.layer,
  HappeningStoreLive,
  InstanceNamesLive,
  ItemStoreLive,
  NotificationStoreLive,
  PluginStoreLive,
  SessionStoreLive,
  TerminalStoreLive,
);

const PluginHostTest = Layer.provideMerge(PluginHostStores, LoftTest({ plugins: [] }));

const startPlugins = (plugins: ReadonlyArray<ServerPlugin.ServerPlugin>) =>
  Effect.scoped(makePlugins(plugins, OPEN_HOOKS).pipe(Effect.provide(Layer.fresh(AllUpdatesLive))));

const withUpgradesTable = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      CREATE TABLE applied_upgrades (
        id text PRIMARY KEY,
        kind text NOT NULL CHECK (kind IN ('upgrade', 'cleanup')),
        applied_at timestamptz NOT NULL
      )
    `;
    yield* sql`CREATE TABLE log (n serial PRIMARY KEY, note text NOT NULL)`;
    return yield* effect;
  }).pipe(Effect.provide(DatabaseTest), Effect.scoped);

const record = (note: string) =>
  Effect.asVoid(Effect.flatMap(SqlClient.SqlClient, (sql) => sql`INSERT INTO log (note) VALUES (${note})`));

const readLog = Effect.flatMap(SqlClient.SqlClient, (sql) =>
  Effect.map(sql<{ note: string }>`SELECT note FROM log ORDER BY n`, (rows) => rows.map(({ note }) => note)),
);

it.live("runs an upgrade task once across restarts and skips it afterwards", () =>
  withUpgradesTable(
    Effect.gen(function* () {
      let sideEffects = 0;
      const tasks = [
        {
          name: "backfill-one",
          kind: "upgrade" as const,
          run: Effect.andThen(
            Effect.sync(() => {
              sideEffects += 1;
            }),
            record("backfill-one"),
          ),
        },
      ];

      const first = yield* runUpgrades({ _tag: "Core" }, tasks);
      const second = yield* runUpgrades({ _tag: "Core" }, tasks);
      const applied = yield* listAppliedUpgrades;

      expect(first).toEqual({
        applied: ["core:backfill-one"],
        skippedAlreadyApplied: [],
        deferredNotAlone: [],
      });
      expect(second).toEqual({
        applied: [],
        skippedAlreadyApplied: ["core:backfill-one"],
        deferredNotAlone: [],
      });
      expect(sideEffects).toBe(1);
      expect(yield* readLog).toEqual(["backfill-one"]);
      expect(applied.map(({ id, kind }) => ({ id, kind }))).toEqual([{ id: "core:backfill-one", kind: "upgrade" }]);
    }),
  ),
);

it.live("defers a cleanup task when not alone, then runs it once when alone", () =>
  withUpgradesTable(
    Effect.gen(function* () {
      let runs = 0;
      const tasks = [
        {
          name: "drop-stale-rows",
          kind: "cleanup" as const,
          run: Effect.andThen(
            Effect.sync(() => {
              runs += 1;
            }),
            record("cleanup"),
          ),
        },
      ];

      const whileShared = yield* runUpgrades({ _tag: "Core" }, tasks, { isAlone: Effect.succeed(false) });
      expect(whileShared).toEqual({
        applied: [],
        skippedAlreadyApplied: [],
        deferredNotAlone: ["core:drop-stale-rows"],
      });
      expect(runs).toBe(0);
      expect(yield* listAppliedUpgrades).toEqual([]);

      const whenAlone = yield* runUpgrades({ _tag: "Core" }, tasks, { isAlone: Effect.succeed(true) });
      expect(whenAlone).toEqual({
        applied: ["core:drop-stale-rows"],
        skippedAlreadyApplied: [],
        deferredNotAlone: [],
      });
      expect(runs).toBe(1);

      const afterAlone = yield* runUpgrades({ _tag: "Core" }, tasks, { isAlone: Effect.succeed(false) });
      expect(afterAlone).toEqual({
        applied: [],
        skippedAlreadyApplied: ["core:drop-stale-rows"],
        deferredNotAlone: [],
      });
      expect(runs).toBe(1);
      expect(yield* readLog).toEqual(["cleanup"]);
    }),
  ),
);

it.live("rolls back and retries cleanly if an upgrade fails before commit", () =>
  withUpgradesTable(
    Effect.gen(function* () {
      let attempt = 0;
      const task = {
        name: "flaky-once",
        kind: "upgrade" as const,
        run: Effect.gen(function* () {
          attempt += 1;
          yield* record(`attempt-${attempt}`);
          if (attempt === 1) {
            return yield* Effect.fail("boom");
          }
        }),
      };

      const firstError = yield* Effect.flip(runUpgrades({ _tag: "Core" }, [task]));
      expect(firstError).toBe("boom");
      expect(yield* readLog).toEqual([]);
      expect(yield* listAppliedUpgrades).toEqual([]);

      const retry = yield* runUpgrades({ _tag: "Core" }, [task]);
      expect(retry.applied).toEqual(["core:flaky-once"]);
      expect(yield* readLog).toEqual(["attempt-2"]);
    }),
  ),
);

it.live("runs each pending upgrade exactly once under concurrent startup", () =>
  withUpgradesTable(
    Effect.gen(function* () {
      let count = 0;
      const task = {
        name: "concurrent-one",
        kind: "upgrade" as const,
        run: Effect.andThen(
          Effect.sync(() => {
            count += 1;
          }),
          record("once"),
        ),
      };

      const results = yield* Effect.all(
        [
          runUpgrades({ _tag: "Core" }, [task]),
          runUpgrades({ _tag: "Core" }, [task]),
          runUpgrades({ _tag: "Core" }, [task]),
        ],
        { concurrency: "unbounded" },
      );

      expect(count).toBe(1);
      expect(yield* readLog).toEqual(["once"]);
      expect(results.flatMap(({ applied }) => applied)).toEqual(["core:concurrent-one"]);
    }),
  ),
);

it.live("keeps core and plugin upgrade namespaces separate and rejects duplicates", () =>
  withUpgradesTable(
    Effect.gen(function* () {
      const alpha = PluginId.make("alpha");
      const beta = PluginId.make("beta");

      const duplicate = yield* Effect.flip(
        runUpgrades({ _tag: "Core" }, [
          { name: "same", kind: "upgrade", run: Effect.void },
          { name: "same", kind: "cleanup", run: Effect.void },
        ]),
      );
      expect(duplicate).toBeInstanceOf(DuplicateUpgrade);

      yield* runUpgrades({ _tag: "Core" }, [{ name: "init", kind: "upgrade", run: record("core") }]);
      yield* runUpgrades({ _tag: "Plugin", id: alpha }, [{ name: "init", kind: "upgrade", run: record("alpha") }]);
      yield* runUpgrades({ _tag: "Plugin", id: beta }, [{ name: "init", kind: "upgrade", run: record("beta") }]);

      expect(yield* readLog).toEqual(["core", "alpha", "beta"]);
      expect((yield* listAppliedUpgrades).map(({ id }) => id)).toEqual([
        "core:init",
        "plugin:alpha:init",
        "plugin:beta:init",
      ]);
    }),
  ),
);

it.live("detects other servers accurately with ChangesLive on PostgreSQL", () =>
  Effect.gen(function* () {
    const changes = yield* Changes;

    expect(yield* isAloneBeside(changes.ownListeners)).toBe(true);

    const otherScope = yield* Scope.make();
    yield* Scope.provide(listenTo(CHANNEL), otherScope);
    expect(yield* isAloneBeside(changes.ownListeners)).toBe(false);

    yield* Scope.close(otherScope, Exit.void);
    expect(yield* isAloneBeside(changes.ownListeners)).toBe(true);
  }).pipe(
    Effect.scoped,
    Effect.provide(
      ChangesLive.pipe(
        Layer.provideMerge(MigratedDatabase),
        Layer.provide(Layer.merge(NodeCrypto.layer, NodeServices.layer)),
      ),
    ),
  ),
);

it.live("awaits ownListeners before counting pg_stat_activity and never subtracts a fluctuating listener", () =>
  Effect.gen(function* () {
    const otherScope = yield* Scope.make();
    yield* Scope.provide(listenTo(CHANNEL), otherScope);

    // Simulate a listener that is not yet active on the first observation (0 -> 1) or drops mid-check (1 -> 0).
    let risingCalls = 0;
    const risingOwn = Effect.sync(() => {
      risingCalls += 1;
      return risingCalls === 1 ? 0 : 1;
    });
    expect(yield* isAloneBeside(risingOwn)).toBe(false);

    let droppingCalls = 0;
    const droppingOwn = Effect.sync(() => {
      droppingCalls += 1;
      return droppingCalls === 1 ? 1 : 0;
    });
    expect(yield* isAloneBeside(droppingOwn)).toBe(false);

    // A listener that only finishes establishing when `own` is awaited must be counted in pg_stat_activity too.
    const ownScope = yield* Scope.make();
    const ctx = yield* Effect.context<SqlClient.SqlClient>();
    let established = false;
    const establishesOnAwait: Effect.Effect<number> = Effect.gen(function* () {
      if (!established) {
        yield* Scope.provide(listenTo(CHANNEL), ownScope).pipe(Effect.provideContext(ctx), Effect.orDie);
        established = true;
      }
      return 1;
    });
    expect(yield* isAloneBeside(establishesOnAwait)).toBe(false);

    yield* Scope.close(otherScope, Exit.void);
    expect(yield* isAloneBeside(establishesOnAwait)).toBe(true);
    yield* Scope.close(ownScope, Exit.void);
  }).pipe(Effect.scoped, Effect.provide(MigratedDatabase)),
);

it.live("blocks plugin takingAway migrations when not alone, runs them when alone, and runs plugin upgrades", () =>
  Effect.gen(function* () {
    const id = PluginId.make("sample-taking");

    const v1Migrations = {
      "0001_Init": Effect.flatMap(
        SqlClient.SqlClient,
        (sql) => sql`CREATE TABLE plugin_sample_taking.items (id text PRIMARY KEY, legacy text, value text)`,
      ),
    };

    const v1 = ServerPlugin.make({
      id,
      name: "Sample Taking",
      description: "Test plugin",
      tables: { migrations: v1Migrations },
      layer: Layer.empty,
    });

    let cleanupRuns = 0;
    let upgradeRuns = 0;

    const v2 = ServerPlugin.make({
      id,
      name: "Sample Taking",
      description: "Test plugin",
      tables: {
        migrations: {
          ...v1Migrations,
          "0002_DropLegacy": Effect.flatMap(
            SqlClient.SqlClient,
            (sql) => sql`ALTER TABLE plugin_sample_taking.items DROP COLUMN legacy`,
          ),
        },
        takingAway: ["0002_DropLegacy"],
      },
      upgrades: [
        {
          name: "seal-initial",
          kind: "upgrade",
          run: Effect.gen(function* () {
            upgradeRuns += 1;
            const sql = yield* SqlClient.SqlClient;
            const keychain = yield* Keychain;
            const sealed = yield* keychain.seal("item-1", Redacted.make("secret-val"));
            const opened = yield* keychain.open("item-1", sealed);
            const decoded = Option.isSome(opened) ? Redacted.value(opened.value) : "";
            yield* sql`INSERT INTO plugin_sample_taking.items (id, value) VALUES ('item-1', ${decoded})`;
          }),
        },
        {
          name: "sweep-old",
          kind: "cleanup",
          run: Effect.sync(() => {
            cleanupRuns += 1;
          }),
        },
      ],
      layer: Layer.empty,
    });

    let aloneNow = false;
    let current: ReadonlyArray<ServerPlugin.ServerPlugin> = [v1];
    const { host } = yield* makePluginHost({
      installed: () => current,
      versionOf: () => undefined,
      usedIn: () => Effect.succeed(new Set([id])),
      openHooks: OPEN_HOOKS,
      isAlone: Effect.sync(() => aloneNow),
    });

    const runner = yield* runPlugins({ plugins: [v1], ...host });
    yield* runner.want(new Set([id]));

    const afterV1 = (yield* SubscriptionRef.get(runner.infos)).find((one) => one.id === id);
    expect(afterV1?.state).toEqual({ _tag: "Running" });

    // Upgrade to v2 while another server is active (!isAlone): NotAlone propagates without marking the plugin Broken.
    current = [v2];
    const blockedError = yield* Effect.flip(runner.install(v2));
    expect(blockedError).toBeInstanceOf(NotAlone);
    expect(blockedError.message).toContain("Another server works on this database");

    const sql = yield* SqlClient.SqlClient;
    const colsWhileBlocked = yield* sql<{ column_name: string }>`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'plugin_sample_taking' AND table_name = 'items'
      ORDER BY column_name
    `;
    expect(colsWhileBlocked.map(({ column_name }) => column_name)).toEqual(["id", "legacy", "value"]);
    expect(upgradeRuns).toBe(0);
    expect(cleanupRuns).toBe(0);

    // Once alone, want retries cleanly without needing an explicit "again" reset: migration + upgrades succeed.
    aloneNow = true;
    yield* runner.want(new Set([id]));

    const runningV2 = (yield* SubscriptionRef.get(runner.infos)).find((one) => one.id === id);
    expect(runningV2?.state).toEqual({ _tag: "Running" });

    const colsAfterAlone = yield* sql<{ column_name: string }>`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'plugin_sample_taking' AND table_name = 'items'
      ORDER BY column_name
    `;
    expect(colsAfterAlone.map(({ column_name }) => column_name)).toEqual(["id", "value"]);
    expect(yield* sql<{ id: string; value: string }>`SELECT id, value FROM plugin_sample_taking.items`).toEqual([
      { id: "item-1", value: "secret-val" },
    ]);
    expect(upgradeRuns).toBe(1);
    expect(cleanupRuns).toBe(1);

    // Restarting the plugin does not re-run either upgrade or cleanup.
    yield* runner.want(new Set());
    yield* runner.want(new Set([id]));
    expect(upgradeRuns).toBe(1);
    expect(cleanupRuns).toBe(1);

    // Erasing the plugin removes its applied_upgrades rows while leaving core rows intact.
    yield* runner.want(new Set());
    yield* runUpgrades({ _tag: "Core" }, [{ name: "core-keep", kind: "upgrade", run: Effect.void }]);
    yield* erase(id);

    const remaining = (yield* listAppliedUpgrades).map(({ id: rowId }) => rowId);
    expect(remaining).toContain("core:core-keep");
    expect(remaining.some((rowId) => rowId.startsWith(`plugin:${id}:`))).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(PluginHostTest)),
);

it.live("propagates NotAlone out of makePlugins on initial startup so the launcher retries after handover", () =>
  Effect.gen(function* () {
    const id = PluginId.make("sample-rolling");
    const v1Migrations = {
      "0001_Init": Effect.flatMap(
        SqlClient.SqlClient,
        (sql) => sql`CREATE TABLE plugin_sample_rolling.rows (id text PRIMARY KEY, obsolete text)`,
      ),
    };
    const v1 = ServerPlugin.make({
      id,
      name: "Sample Rolling",
      description: "Test plugin",
      tables: { migrations: v1Migrations },
      layer: Layer.empty,
    });
    const v2 = ServerPlugin.make({
      id,
      name: "Sample Rolling",
      description: "Test plugin",
      tables: {
        migrations: {
          ...v1Migrations,
          "0002_DropObsolete": Effect.flatMap(
            SqlClient.SqlClient,
            (sql) => sql`ALTER TABLE plugin_sample_rolling.rows DROP COLUMN obsolete`,
          ),
        },
        takingAway: ["0002_DropObsolete"],
      },
      layer: Layer.empty,
    });

    // Boot v1 first so the plugin schema exists.
    yield* startPlugins([v1]);

    // Simulate another server listening on the database when the replacement starts with v2.
    const otherServer = yield* Scope.make();
    yield* Scope.provide(listenTo(CHANNEL), otherServer);

    const startupError = yield* Effect.flip(startPlugins([v2]));
    expect(startupError).toBeInstanceOf(NotAlone);
    expect(startupError.message).toContain("0002_DropObsolete");

    // Once the older server disconnects, starting v2 succeeds cleanly.
    yield* Scope.close(otherServer, Exit.void);
    yield* startPlugins([v2]);

    const sql = yield* SqlClient.SqlClient;
    const cols = yield* sql<{ column_name: string }>`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'plugin_sample_rolling' AND table_name = 'rows'
      ORDER BY column_name
    `;
    expect(cols.map(({ column_name }) => column_name)).toEqual(["id"]);
  }).pipe(Effect.scoped, Effect.provide(PluginHostTest)),
);

it.live("defers plugin cleanup upgrades when not alone without failing plugin startup", () =>
  Effect.gen(function* () {
    const id = PluginId.make("sample-cleanup");
    let upgradeRuns = 0;
    let cleanupRuns = 0;

    const plugin = ServerPlugin.make({
      id,
      name: "Sample Cleanup",
      description: "Test plugin",
      upgrades: [
        {
          name: "always-once",
          kind: "upgrade",
          run: Effect.sync(() => {
            upgradeRuns += 1;
          }),
        },
        {
          name: "alone-once",
          kind: "cleanup",
          run: Effect.sync(() => {
            cleanupRuns += 1;
          }),
        },
      ],
      layer: Layer.empty,
    });

    let aloneNow = false;
    const { host } = yield* makePluginHost({
      installed: () => [plugin],
      versionOf: () => undefined,
      usedIn: () => Effect.succeed(new Set([id])),
      openHooks: OPEN_HOOKS,
      isAlone: Effect.sync(() => aloneNow),
    });

    const runner = yield* runPlugins({ plugins: [plugin], ...host });
    yield* runner.want(new Set([id]));

    const first = (yield* SubscriptionRef.get(runner.infos)).find((one) => one.id === id);
    expect(first?.state).toEqual({ _tag: "Running" });
    expect(upgradeRuns).toBe(1);
    expect(cleanupRuns).toBe(0);

    aloneNow = true;
    yield* runner.want(new Set());
    yield* runner.want(new Set([id]));

    expect(upgradeRuns).toBe(1);
    expect(cleanupRuns).toBe(1);
    expect(
      (yield* listAppliedUpgrades)
        .filter((row) => row.id.startsWith(`plugin:${id}:`))
        .map(({ id: rowId, kind }) => ({ id: rowId, kind })),
    ).toEqual([
      { id: `plugin:${id}:always-once`, kind: "upgrade" },
      { id: `plugin:${id}:alone-once`, kind: "cleanup" },
    ]);
  }).pipe(Effect.scoped, Effect.provide(PluginHostTest)),
);
