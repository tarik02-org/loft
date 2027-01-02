import { atomically } from "@loft/database/statements";
import type * as Domain from "@loft/domain/Auth";
import { strangersName } from "@loft/domain/hiddenText";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Result from "effect/Result";
import * as SqlClient from "effect/sql/SqlClient";

import { Secrets } from "../secrets/Secrets.ts";
import { OWN_PATH, ProgramSignIns } from "./ProgramSignIns.ts";
import type { NewProgram } from "./ProgramSignIns.ts";
import { makeWaitingPrograms, WAITS } from "./waitingPrograms.ts";
import { makeProgramGrants } from "./programGrants.ts";
import { backTo, decodeProgram, encodeProgram, invalid, mayLeadTo, readRequest } from "./programRequest.ts";

const SEALED_FOR = "program of OAuth";

/** The program `loft` is the person's own, on their computer: it reaches what they do. */
const OWN_LIMITS: Domain.Limits = [{ level: "full", reach: { _tag: "Everywhere" } }];
/** Of Base32, which has no two that look alike. */
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

const makeProgramSignIns = Effect.fn("makeProgramSignIns")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const secrets = yield* Secrets;
  const random = yield* SecureRandom.SecureRandom;
  const waiting = yield* makeWaitingPrograms();
  const { fresh, hashOf, give, exchange, revoke } = yield* makeProgramGrants(waiting.heard);

  const inOne = <A, E>(effect: Effect.Effect<A, E>) =>
    Effect.provideService(atomically(effect), SqlClient.SqlClient, sql);

  const programOf = (clientId: string) =>
    Effect.gen(function* () {
      const sealed = Result.getOrUndefined(Base64Url.decode(clientId));
      return sealed === undefined
        ? undefined
        : yield* Effect.flatMap(secrets.open(sealed, SEALED_FOR), (opened) => decodeProgram(Redacted.value(opened)));
    }).pipe(Effect.orElseSucceed(() => undefined));

  const register = Effect.fn("ProgramSignIns.register")(function* (program: NewProgram) {
    if (program.redirectUris.length === 0 || !program.redirectUris.every(mayLeadTo)) {
      return undefined;
    }
    const text = yield* Effect.orDie(encodeProgram(program));
    return Base64Url.encode(yield* secrets.seal(Redacted.make(text), SEALED_FOR));
  });

  const look = Effect.fn("ProgramSignIns.look")(function* (text: string, origin: string) {
    const { program, redirectUri, isOwn } = yield* readRequest(text, origin, programOf);
    return { name: strangersName(program.name), leadsTo: redirectUri, isOwn };
  });

  const agree: ProgramSignIns["Service"]["agree"] = Effect.fn("ProgramSignIns.agree")(function* (
    { query: text, name, limits, days },
    origin,
  ) {
    const { clientId, redirectUri, challenge, resource, state, isOwn } = yield* readRequest(text, origin, programOf);
    const chosen = isOwn ? OWN_LIMITS : limits;
    if (chosen === null) {
      return yield* invalid("Say what it reaches");
    }
    const code = yield* fresh;
    yield* give({
      name,
      limits: chosen,
      days,
      secret: yield* hashOf(code),
      client: yield* hashOf(clientId),
      browser: { redirectUri, challenge },
      resource,
    });
    return backTo(redirectUri, state, origin, { code });
  });

  const wait: ProgramSignIns["Service"]["wait"] = Effect.fn("ProgramSignIns.wait")(function* (
    { clientId, resource },
    address,
  ) {
    const program = yield* programOf(clientId);
    if (program === undefined || resource !== `${address}${OWN_PATH}`) {
      return undefined;
    }
    const secret = yield* fresh;
    const letters = Array.from(yield* Effect.orDie(random.randomBytes(8)), (byte) => LETTERS.charAt(byte % 32)).join(
      "",
    );
    const code = `${letters.slice(0, 4)}-${letters.slice(4)}`;
    const hasRoom = yield* waiting.add({
      code,
      name: strangersName(program.name),
      secret: yield* hashOf(secret),
      client: yield* hashOf(clientId),
      resource,
    });
    return hasRoom ? { secret: Redacted.make(secret), code, lasts: Duration.toSeconds(WAITS) } : undefined;
  });

  const waitingInIns = waiting.list();

  const letIn: ProgramSignIns["Service"]["letIn"] = Effect.fn("ProgramSignIns.letIn")(function* ({ code, name }) {
    const one = yield* waiting.take(code);
    if (one === undefined) {
      return yield* invalid("This app is no longer waiting. Start the sign-in again in the app.");
    }
    const { secret, client, resource } = one;
    // Together, so that it still waits where the name is taken.
    yield* give({ name, limits: OWN_LIMITS, days: null, secret, client, resource });
    return undefined;
  }, inOne);

  const refuse = Effect.fn("ProgramSignIns.refuse")(waiting.refuse);

  return ProgramSignIns.of({ register, look, agree, wait, waiting: waitingInIns, letIn, refuse, exchange, revoke });
});

export const ProgramSignInsLive = Layer.effect(ProgramSignIns, makeProgramSignIns());
