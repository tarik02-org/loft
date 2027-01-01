import * as NodeServices from "@effect/platform-node/NodeServices";
import { Self } from "@loft/plugin/Self";
import { Folder } from "@loft/plugin/server/Folder";
import { makeLiveness } from "@loft/plugin/server/Liveness";
import { STATUSES } from "@loft/plugin/statuses";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as RcMap from "effect/RcMap";
import * as Redacted from "effect/Redacted";

import type { AddVault, Vault, VaultId, VaultProblem } from "../Vault.ts";
import { command, serve } from "./bw.ts";
import type { Served } from "./bw.ts";
import { readStatus, readUnlocked } from "./items.ts";
import { problem } from "./problem.ts";
import { Program } from "./Program.ts";
import type { VaultTable } from "./vaultTable.ts";

/** The program takes some 200 MB, so it goes when nobody has asked for a while. It is back in two seconds. */
const RESTS_AFTER = Duration.minutes(10);

const lockedWords = ({ name }: Vault) => `${name} is locked. Unlock it in Connections → Passwords.`;

/** Bitwarden's program, once for each vault that somebody asks something of, and the folders that it keeps them in. */
export const makeOpenVaults = Effect.fn("makeOpenVaults")(function* (table: VaultTable) {
  const folder = yield* Folder;
  const program = yield* Program;
  const { tell } = yield* Self;
  const liveness = makeLiveness<VaultId>(tell(STATUSES));
  const node = yield* Layer.build(NodeServices.layer);
  const fs = yield* Effect.provide(FileSystem.FileSystem, node);

  const placeOf = Effect.fnUntraced(function* (id: VaultId) {
    return { program: yield* program.path, folder: `${yield* folder.path}/${id}` };
  });
  const served = yield* RcMap.make({
    idleTimeToLive: RESTS_AFTER,
    lookup: Effect.fnUntraced(function* (id: VaultId) {
      const vault = yield* table.get(id);
      const session = yield* table.sessionOf(id);
      if (Option.isNone(session)) {
        return yield* problem(lockedWords(vault), true);
      }
      const made = yield* serve(yield* placeOf(id), session.value);
      // What was changed elsewhere meanwhile. It works without that too.
      yield* Effect.ignore(made.ask(Effect.succeed, "POST", "/sync"));
      return made;
    }, Effect.provide(node)),
  });
  /** A program that runs here goes on with the session that it has, also where another server has locked the vault. */
  const mustBeOpen = Effect.fnUntraced(function* (id: VaultId) {
    const vault = yield* table.get(id);
    return vault.isOpen ? undefined : yield* problem(lockedWords(vault), true);
  });
  const forget = (id: VaultId) =>
    Effect.ignore(Effect.flatMap(folder.path, (path) => fs.remove(`${path}/${id}`, { recursive: true })));

  /** What opens the vault from now on, for the master password. */
  const sessionFor = Effect.fnUntraced(
    function* (id: VaultId, password: Redacted.Redacted) {
      const vault = yield* serve(yield* placeOf(id), undefined);
      const { raw } = yield* vault
        .ask(readUnlocked, "POST", "/unlock", {
          password: Redacted.value(password),
        })
        .pipe(
          Effect.catchTag("VaultProblem", (error) =>
            /decrypt|master password/i.test(error.detail) ? problem("This isn't the master password") : error,
          ),
        );
      const { template } = yield* vault.ask(readStatus, "GET", "/status");
      return { session: raw, email: template.userEmail ?? "" };
    },
    Effect.scoped,
    Effect.provide(node),
  );

  return {
    /** Asks the vault, which has to be open. */
    using: <A>(id: VaultId, use: (vault: Served) => Effect.Effect<A, VaultProblem>) =>
      Effect.scoped(
        Effect.flatMap(
          Effect.andThen(mustBeOpen(id), RcMap.get(served, id)).pipe(
            Effect.tapError(() => RcMap.invalidate(served, id)),
          ),
          use,
        ),
      ).pipe(
        Effect.tap(() => liveness.heard(id)),
        Effect.tapError(({ detail, isLocked = false }) => (isLocked ? Effect.void : liveness.down(id, detail))),
      ),
    factsOf: (id: VaultId) => liveness.factsOf(id, { heard: "Last answer" }),
    /** Has the next one who asks start it anew. */
    end: (id: VaultId) => RcMap.invalidate(served, id),
    sessionFor,
    /** Signs in to a vault that is not here yet. */
    signIn: Effect.fnUntraced(function* (
      id: VaultId,
      {
        address,
        clientId,
        clientSecret,
        password,
      }: Pick<AddVault, "address" | "clientId" | "clientSecret" | "password">,
    ) {
      const at = yield* placeOf(id);
      yield* Effect.catchTag(
        fs.makeDirectory(at.folder, { recursive: true, mode: 0o700 }),
        "PlatformError",
        ({ message }) => problem(message),
      );
      yield* command(at, ["config", "server", address.replace(/\/+$/, "")]);
      yield* command(at, ["login", "--apikey"], { BW_CLIENTID: clientId, BW_CLIENTSECRET: clientSecret });
      return yield* sessionFor(id, password);
    }),
    /** Removes what the program has kept of it. */
    forget,
  };
});
