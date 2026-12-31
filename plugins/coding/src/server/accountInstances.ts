import { uuid } from "@loft/database/Store";
import { query } from "@loft/database/statements";
import { PluginId } from "@loft/domain/Plugin";
import { Equipment } from "@loft/plugin/server/Equipment";
import { Keychain } from "@loft/plugin/server/Keychain";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { ForgeAdapter } from "../contract/Adapters.ts";
import { accountsOf, isFor } from "../contract/Forge.ts";
import type { Account } from "../contract/Forge.ts";
import { Accounts, NOT_READ } from "../contract/Accounts.ts";
import { Forges } from "./Forges.ts";

// What the rest of Loft knows of accounts: what threads can work with, and what needs a credential.

/** What the abilities of a host come to for agents, in a few words. */
const aboutOf = ({ forge, code, issues }: ForgeAdapter, account: Account): string => {
  const { address, person, opens } = account;
  const isIssues = issues !== undefined && isFor(account, forge);
  const what = [
    ...(code === undefined ? [] : ["pull requests, checks"]),
    ...(isIssues ? [forge.language === undefined ? "issues" : `issues (${forge.language})`] : []),
    ...opens.filter((one) => one !== forge.name),
  ];
  return `${what.join(", ")} on ${new URL(address).host}, as ${person.login}`;
};

/**
 * Those that nobody can work with now, as the plugin of their host does not run, or as they cannot be read: they still need
 * their credential.
 */
export const idleAccounts = Keychain.addMade(
  Effect.map(Effect.all([Accounts, Forges]), ([{ list, uses }, { adapters }]) => ({
    credentials: Effect.map(Effect.all([list, uses, adapters]), ([accounts, all, kinds]) =>
      all
        .filter(({ id, kind }) => !kinds.has(kind) || !accounts.some((account) => account.id === id))
        .map(({ id, kind, name, credential }) => ({
          credential,
          kindName: `Account on ${kind}`,
          name,
          row: id,
          zones: null,
          problem: kinds.has(kind) ? `${NOT_READ}.` : `The plugin for ${kind} does not run`,
        })),
    ),
  })),
);

/** Each is of the plugin of its host, as people see it, though that has no accounts of its own. */
export const accountInstances = Equipment.addMade(
  Effect.gen(function* () {
    const { list } = yield* Accounts;
    const { adapters } = yield* Forges;
    const sql = yield* SqlClient.SqlClient;
    return {
      list: Effect.map(Effect.all([list, adapters]), ([accounts, kinds]) =>
        // One whose plugin does not run cannot be used.
        accounts.flatMap((account) => {
          const adapter = kinds.get(account.kind);
          return adapter === undefined
            ? []
            : [
                {
                  kind: PluginId.make(account.kind),
                  kindName: `${accountsOf(adapter.forge)} account`,
                  name: account.name,
                  about: aboutOf(adapter, account),
                  shownAs: `${new URL(account.address).host} · ${account.person.login}`,
                  credential: account.credential,
                  problem: account.problem,
                  row: account.id,
                },
              ];
        }),
      ),
      rename: (row, name) =>
        Effect.asVoid(query(sql`UPDATE plugin_coding.accounts SET name = ${name} WHERE id = ${uuid(row)}`)),
    };
  }),
);
