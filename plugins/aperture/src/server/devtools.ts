import * as NodeSocket from "@effect/platform-node/NodeSocket";
import type { Passkey } from "@loft/domain/Passkey";
import * as JsonText from "@loft/utils/JsonText";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";

import { ApertureProblem } from "../Browser.ts";
import { preferCommonKind } from "./page/commonKind.ts";
import type { SessionRoutes } from "./session.ts";

/** What a page asks of a security key is answered by one that Loft holds there. */
export interface HeldKey {
  /** The passkey as it is now, if it has changed since this was asked last, or since it was given. */
  readonly changed: Effect.Effect<Passkey | undefined, ApertureProblem>;
}

const Message = Schema.Struct({
  id: Schema.optionalKey(Schema.Int),
  result: Schema.optionalKey(Schema.Unknown),
  error: Schema.optionalKey(Schema.Struct({ message: Schema.String })),
});
type Message = typeof Message.Type;
const decodeMessage = Schema.decodeUnknownOption(Schema.fromJsonString(Message));

const readAdded = Schema.decodeUnknownEffect(Schema.Struct({ authenticatorId: Schema.String }));
const Credentials = Schema.Struct({
  credentials: Schema.Array(
    Schema.Struct({
      credentialId: Schema.String,
      rpId: Schema.optionalKey(Schema.String),
      privateKey: Schema.RedactedFromValue(Schema.String),
      userHandle: Schema.optionalKey(Schema.String),
      userName: Schema.optionalKey(Schema.String),
      signCount: Schema.Int,
    }),
  ),
});

const ANSWERS_WITHIN = "10 seconds";
const readCredentials = Schema.decodeUnknownEffect(Credentials);

/** Reads what was answered. `Effect.succeed` where that does not matter. */
type Reads<A> = (answer: unknown) => Effect.Effect<A, Schema.SchemaError>;

/** One that is built into a device, and has seen the right finger. */
const KEY = {
  protocol: "ctap2",
  ctap2Version: "ctap2_1",
  transport: "internal",
  hasResidentKey: true,
  hasUserVerification: true,
  isUserVerified: true,
  automaticPresenceSimulation: true,
  defaultBackupEligibility: true,
  defaultBackupState: true,
};
const forAddresses = (text: string) => text.replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const plain = (text: string) =>
  text
    .replaceAll("-", "+")
    .replaceAll("_", "/")
    .padEnd(Math.ceil(text.length / 4) * 4, "=");

const broken = (detail: string) => new ApertureProblem({ reason: { _tag: "Unavailable" }, detail });

/**
 * Holds a key in a tab until the scope closes, with a passkey if one is given. It is there for pages that load from then
 * on, and nobody else in the browser gets to it.
 */
export const holdKey = Effect.fn("holdKey")(
  function* ({ url, token }: SessionRoutes, target: string, given: Passkey | undefined) {
    const socket = yield* Socket.makeWebSocket(
      UrlPath.make`${UrlPath.raw(url.replace(/^http/, "ws"))}/cdp/devtools/page/${target}`,
      { headers: { authorization: `Bearer ${Redacted.value(token)}` } },
    );
    const pull = yield* Socket.readerString(socket);
    const { write } = yield* socket.writer;
    const waiting = new Map<number, Deferred.Deferred<Message>>();
    /** Fails once nothing more is heard. */
    const over = yield* Deferred.make<never, ApertureProblem>();
    let asked = 0;
    yield* pull.pipe(
      Effect.flatMap((frames) =>
        Effect.forEach(
          frames.map((frame) => decodeMessage(frame)).filter(Option.isSome),
          ({ value }) => {
            const answer = waiting.get(value.id ?? 0);
            return answer === undefined ? Effect.void : Deferred.succeed(answer, value);
          },
          { discard: true },
        ),
      ),
      Effect.forever,
      Effect.catchTag("SocketError", ({ message }) => Deferred.fail(over, broken(message))),
      Effect.forkScoped,
    );
    const ask = Effect.fnUntraced(function* <A>(read: Reads<A>, method: string, params: Schema.Json) {
      asked += 1;
      const id = asked;
      const answer = yield* Deferred.make<Message>();
      waiting.set(id, answer);
      yield* write(JsonText.of({ id, method, params }));
      const { result, error } = yield* Effect.raceFirst(Deferred.await(answer), Deferred.await(over)).pipe(
        Effect.timeoutOrElse({
          duration: ANSWERS_WITHIN,
          orElse: () => Effect.fail(broken("The browser's DevTools do not answer")),
        }),
        Effect.ensuring(Effect.sync(() => waiting.delete(id))),
      );
      return yield* error === undefined
        ? Effect.catchTag(read(result), "SchemaError", () => broken(`${method} answered otherwise`))
        : broken(`${method}: ${error.message}`);
    });

    yield* ask(Effect.succeed, "WebAuthn.enable", { enableUI: false });
    const { authenticatorId } = yield* ask(readAdded, "WebAuthn.addVirtualAuthenticator", { options: KEY });
    yield* ask(Effect.succeed, "Page.enable", {});
    yield* ask(Effect.succeed, "Page.addScriptToEvaluateOnNewDocument", { source: `(${String(preferCommonKind)})();` });
    if (given !== undefined) {
      const { credentialId, rpId, privateKey, userHandle, userName, counter } = given;
      yield* ask(Effect.succeed, "WebAuthn.addCredential", {
        authenticatorId,
        credential: {
          credentialId: plain(credentialId),
          isResidentCredential: true,
          rpId,
          privateKey: plain(Redacted.value(privateKey)),
          userHandle: plain(userHandle),
          userName,
          // Below zero it stays, and the site is told zero.
          signCount: counter === 0 ? -1 : counter,
          backupEligibility: true,
          backupState: true,
        },
      });
    }

    let last = given;
    return {
      changed: Effect.gen(function* () {
        const { credentials } = yield* ask(readCredentials, "WebAuthn.getCredentials", { authenticatorId });
        const now =
          given === undefined
            ? credentials.at(-1)
            : credentials.find((one) => forAddresses(one.credentialId) === given.credentialId);
        const counter = Math.max(now?.signCount ?? 0, 0);
        const credentialId = forAddresses(now?.credentialId ?? "");
        if (now === undefined || (credentialId === last?.credentialId && counter === last.counter)) {
          return undefined;
        }
        last = {
          credentialId,
          rpId: now.rpId ?? given?.rpId ?? "",
          userHandle: forAddresses(now.userHandle ?? ""),
          userName: now.userName ?? given?.userName ?? "",
          privateKey: Redacted.make(forAddresses(Redacted.value(now.privateKey))),
          counter,
          createdAt: given?.createdAt ?? (yield* Clock.currentTimeMillis),
        };
        return last;
      }).pipe(Effect.catchTag("SocketError", ({ message }) => Effect.fail(broken(message)))),
    } satisfies HeldKey;
  },
  Effect.catchTag("SocketError", ({ message, reason }) =>
    Effect.fail(
      reason._tag === "SocketOpenError" && (reason.status === 403 || reason.status === 404)
        ? new ApertureProblem({
            reason: { _tag: "Forbidden" },
            detail: "Browsers of this Aperture take no passkeys: its sessions are without the feature “cdp”",
          })
        : broken(`The browser's DevTools broke off: ${message}`),
    ),
  ),
  Effect.provide(NodeSocket.layerWebSocketConstructor),
);
