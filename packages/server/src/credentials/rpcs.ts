import { ConnectionRpcs } from "@loft/domain/ConnectionRpcs";
import { CredentialRpcs } from "@loft/domain/CredentialRpcs";
import * as Effect from "effect/Effect";

import { once } from "@loft/database/once";
import { Connections } from "./Connections.ts";
import { Credentials } from "./Credentials.ts";
import { GivenCredentials } from "./GivenCredentials.ts";
import { makeKeychain } from "../keychain/keychain.ts";

export const credentialRpcs = CredentialRpcs.toLayer(
  Effect.gen(function* () {
    const keychain = yield* makeKeychain();
    const given = yield* GivenCredentials;
    return CredentialRpcs.of({
      "credentials.list": () => keychain.list,
      "credentials.create": ({ newId, ...credential }) =>
        once(newId, keychain.madeAs, keychain.create(credential, newId)),
      "credentials.update": ({ ref, newId, ...credential }) => keychain.update(ref, credential, newId),
      "credentials.remove": ({ ref }) => keychain.remove(ref),
      "credentials.publicKey": ({ ref }) => keychain.publicKey(ref),
      "credentials.given": () => given.all,
      "credentials.takeBack": ({ threadId, ref }) => given.takeBack(threadId, ref),
      "credentials.tryMove": ({ ref, to }) => keychain.tryMove(ref, to),
      "credentials.move": ({ ref, to, description }) => keychain.move(ref, to, description),
      "credentials.keep": ({ ref, ...kept }) => given.keep(ref, kept),
    });
  }),
);

export const connectionRpcs = ConnectionRpcs.toLayer(
  Effect.gen(function* () {
    const credentials = yield* Credentials;
    const store = yield* Connections;
    return ConnectionRpcs.of({
      "connections.list": () => store.all,
      "connections.connect": ({ newId, ...input }) => once(newId, credentials.madeAs, store.connect(input, newId)),
      "connections.createApp": ({ newId, ...app }) => once(newId, store.appMadeAs, store.createApp(app, newId)),
      "connections.saveService": (other) => store.saveService(other),
      "connections.changeApp": (change) => store.changeApp(change),
      "connections.removeApp": ({ id }) => store.removeApp(id),
    });
  }),
);
