import { Folder } from "@loft/plugin/server/Folder";
import { Keychain } from "@loft/plugin/server/Keychain";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import { agreedIn, ASKING, configOf, FILES, keyIn, knownHostsOf } from "./config.ts";
import type { Hop } from "./config.ts";
import { signInWith } from "./signIns.ts";
import { Ways } from "./Ways.ts";

export const makeWays = Effect.fn("makeWays")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const keychain = yield* Keychain;
  const { path } = yield* Folder;
  const folderOf = (id: string) => Effect.map(path, (own) => `${own}/ways/${id}`);

  const signInOf = signInWith(keychain);

  const prepare: Ways["Service"]["prepare"] = Effect.fn("Ways.prepare")(function* (id, hosts, options) {
    // ssh writes names so into the file of known hosts, and asks for passwords by them.
    const stored = hosts.map((host) => ({ ...host, name: host.name.toLowerCase() }));
    const signIns = yield* Effect.forEach(stored, ({ credential }) => signInOf(credential), { concurrency: 4 });
    const hops = stored.flatMap((host, at): ReadonlyArray<Hop> => {
      const signIn = signIns[at];
      return signIn === undefined ? [] : [{ ...host, signingIn: signIn.how }];
    });
    const folder = yield* folderOf(id);
    yield* Effect.gen(function* () {
      yield* fs.makeDirectory(`${folder}/${FILES.passwords}`, { recursive: true });
      yield* fs.chmod(folder, 0o700);
      const write = (name: string, text: string, mode = 0o600) =>
        fs.writeFileString(`${folder}/${name}`, text, { mode });
      yield* write(FILES.config, configOf(folder, hops, options));
      yield* write(FILES.known, knownHostsOf(hops));
      yield* write(FILES.ask, ASKING, 0o700);
      yield* Effect.forEach(
        stored,
        ({ name }, at) => {
          const password = signIns[at]?.password;
          return password === undefined
            ? Effect.void
            : write(`${FILES.passwords}/${name}`, `${Redacted.value(password)}\n`);
        },
        { discard: true },
      );
    }).pipe(Effect.orDie);
    return { folder, name: stored.at(-1)?.name ?? "" };
  });

  const agreed = Effect.fn("Ways.agreed")(function* (id: string, names: ReadonlyArray<string>) {
    const file = agreedIn(yield* folderOf(id));
    if (!(yield* fs.exists(file))) {
      return undefined;
    }
    const known = yield* fs.readFileString(file);
    return new Map(
      names.flatMap((name) => {
        const key = keyIn(known, name.toLowerCase());
        return key === undefined ? [] : [[name, key] as const];
      }),
    );
  }, Effect.orDie);

  const forget = Effect.fn("Ways.forget")(function* (id: string) {
    const folder = yield* folderOf(id);
    yield* Effect.forEach([folder, agreedIn(folder)], (one) => fs.remove(one, { recursive: true, force: true }), {
      discard: true,
    }).pipe(
      Effect.ignore({
        log: "Warn",
        message: "What was written down for a sign-in is still there",
      }),
    );
  });

  return Ways.of({ prepare, agreed, forget });
});

export const WaysLive = Layer.effect(Ways, makeWays());
