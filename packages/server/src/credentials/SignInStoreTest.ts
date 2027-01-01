import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import type { AddedSignIn, SignInOf, SignInQueries } from "./startedSignIns.ts";

const LASTS = Duration.toMillis("1 hour");

interface Row extends AddedSignIn {
  readonly at: number;
}

/** `SignInQueries` in memory. It does not know which MCP servers there are, so what was started for one stays there. */
export const makeSignInStoreTest = (): SignInQueries => {
  let rows: ReadonlyArray<Row> = [];
  const find = (of: SignInOf, stateHash: string) =>
    Effect.map(Clock.currentTimeMillis, (now) =>
      rows.find(
        (one) =>
          one.stateHash === stateHash && (one.mcpServer === null) === (of === "Service") && now - one.at <= LASTS,
      ),
    );

  return {
    add: (signIn) =>
      Effect.map(Clock.currentTimeMillis, (at) => {
        rows = [...rows, { ...signIn, at }];
      }),
    ofOther: (of, stateHash, holderHash) =>
      Effect.map(find(of, stateHash), (found) =>
        found === undefined || found.holderHash === holderHash ? undefined : { isFromShell: found.isFromShell },
      ),
    take: (of, stateHash, holderHash) =>
      Effect.map(find(of, stateHash), (found) => {
        if (found?.holderHash !== holderHash) {
          return undefined;
        }
        rows = rows.filter((one) => one !== found);
        return { mcpServer: found.mcpServer, sealed: found.sealed };
      }),
  };
};
