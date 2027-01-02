import type { NextKey } from "./linkWords.ts";
import { ask } from "@loft/database/Store";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Signature from "effect/crypto/Signature";
import * as Socket from "effect/socket/Socket";

import { OwnTls } from "../secrets/OwnTls.ts";
import { Secrets } from "../secrets/Secrets.ts";
import { Stopping } from "../site/Stopping.ts";
import { ComputerStore } from "./ComputerStore.ts";
import { makeDaemonOf } from "./computerDaemon.ts";
import type { ComputerCall } from "./ComputerLinks.ts";
import type { ComputerDoor, Decided } from "./computerDoor.ts";
import { makeComputerHearing, plainProblem } from "./computerHearing.ts";
import { makeLinkPorts } from "./linkPorts.ts";
import { makeLinkVitals } from "./linkVitals.ts";
import { linkMailbox, writeToLink } from "./linkMailbox.ts";
import { FILE, framed, Hello, PROTOCOL, ServerWord, signedBytes } from "./linkWords.ts";
import { newLink } from "./openComputers.ts";
import { ProgramFiles } from "./ProgramFiles.ts";
import type { OpenComputers } from "./openComputers.ts";

/** It says something every five seconds. */
const SILENCE = Duration.seconds(15);
/** Longer than anything is that one says before it is let in. */
const LONGEST_HELLO = 4096;

const decodeHello = Schema.decodeUnknownOption(Schema.fromJsonString(Hello));
const encodeWord = Schema.encodeSync(Schema.fromJsonString(ServerWord));

/** What Loft says goes out one after another, whoever says it. */
export const makeSpeaking = Effect.fnUntraced(function* ({ write }: Socket.Writer) {
  const { queue, offer, overflow } = yield* linkMailbox<string | Uint8Array, Socket.SocketError>(
    new Socket.SocketError({ reason: new Socket.SocketWriteError({ cause: "Loft Link writer overflow" }) }),
  );
  const drain = Queue.take(queue).pipe(
    Effect.flatMap((frame) => writeToLink(write(frame))),
    Effect.forever,
  );

  return {
    say: (word: ServerWord): void => {
      offer(encodeWord(word));
    },
    send: (channel: number, bytes: Uint8Array): void => {
      offer(framed(channel, bytes));
    },
    sendFile: (bytes: Uint8Array) => Effect.asVoid(Queue.offer(queue, framed(FILE, bytes))),
    speaking: Effect.raceFirst(overflow, drain),
  };
});

/** Speaks with computers that call, each for as long as it is there. */
export const makeComputerCalls = Effect.fn("makeComputerCalls")(function* (
  door: ComputerDoor,
  open: OpenComputers,
  tell: Effect.Effect<void>,
) {
  const store = yield* ComputerStore;
  const daemonOf = yield* makeDaemonOf();
  const files = yield* ProgramFiles;
  const stopping = yield* Stopping;
  const ownTls = yield* OwnTls;
  const random = yield* SecureRandom.SecureRandom;
  const signature = yield* Signature.Signature;
  // It stays the same for as long as the key of this server's secrets does, also on another machine.
  const server = yield* (yield* Secrets).fingerprint(new TextEncoder().encode("the Loft that computers call"));

  const isSigned = (key: Uint8Array, signed: Uint8Array, text: Uint8Array) =>
    Signature.publicKey(Signature.ed25519, key).pipe(
      Effect.flatMap((known) => signature.verify(known, signed, text)),
      // A key that is none.
      Effect.orElseSucceed(() => false),
    );

  return Effect.fn("ComputerLinks.serve")(function* ({ origin, pin, socket, address }: ComputerCall) {
    // Before anything is said: it may change while the computer is let in.
    const met = pin ?? (yield* ownTls.now)?.pin;
    const { pull } = yield* socket.reader;
    const { say, send, sendFile, speaking } = yield* makeSpeaking(yield* socket.writer);

    const talking = Effect.gen(function* () {
      const challenge = Base64Url.encode(yield* random.randomBytes(32));
      say({ type: "hello", protocol: PROTOCOL, server, challenge });
      const heard = yield* Effect.timeoutOption(pull, SILENCE);
      const [first, ...others] = Option.getOrElse(heard, () => []);
      const said = typeof first !== "string" || first.length > LONGEST_HELLO ? Option.none() : decodeHello(first);
      const textWith = (next?: string) => signedBytes({ origin, pin }, { server, challenge }, next);
      if (Option.isNone(said) || !(yield* isSigned(said.value.key, said.value.signature, textWith()))) {
        return;
      }
      const hello = said.value;
      const known = { bytes: hello.key, key: Base64.encode(hello.key) };
      /** Says whether it is known by the next key now. */
      const renew = Effect.fnUntraced(function* ({ key: bytes, signature: own, former }: NextKey) {
        const next = Base64.encode(bytes);
        const isTold =
          (yield* isSigned(bytes, own, textWith(next))) && (yield* isSigned(known.bytes, former, textWith(next)));
        if (!isTold || !(yield* ask(store.renew(known.key, next)))) {
          return false;
        }
        Object.assign(known, { bytes, key: next });
        return true;
      });
      const tellTaken = Effect.sync(() => {
        say({ type: "keyTaken", key: known.key });
      });
      // Told before, and it does not know what became of that: Loft may have it already, and the one before no more.
      const isRenewed = hello.next !== undefined && (yield* renew(hello.next));
      const over = yield* Deferred.make<void>();
      const daemon = yield* daemonOf(hello);
      const link = newLink({
        say,
        send,
        end: Effect.asVoid(Deferred.succeed(over, undefined)),
        ports: hello.ports === true ? makeLinkPorts({ say, send }) : undefined,
        reaches: hello.reaches === true,
        traceless: hello.traceless,
        home: hello.home,
        vitals: hello.vitals === true ? makeLinkVitals(say) : undefined,
        daemon,
      });
      const { hear, letIn } = makeComputerHearing(known, link, {
        door,
        sendFile,
        store,
        tell,
        scope: yield* Effect.scope,
        renew: (next) => Effect.flatMap(renew(next), (isDone) => (isDone ? tellTaken : Effect.void)),
      });

      const hearing = Effect.gen(function* () {
        yield* Effect.forEach(others, hear, { discard: true });
        for (;;) {
          const messages = yield* Effect.timeoutOption(pull, SILENCE);
          if (Option.isNone(messages)) {
            return;
          }
          yield* Effect.forEach(messages.value, hear, { discard: true });
        }
      });
      const working = Effect.gen(function* () {
        // A newer server goes on with an older protocol for as long as it can.
        const isOutdated = hello.protocol !== PROTOCOL || daemon === undefined;
        const decided: Decided = isOutdated
          ? { refused: "outdated" }
          : yield* Effect.scoped(door.decide({ key: known.key, hello, address, asked: { server, challenge } }, say));
        if ("refused" in decided) {
          say({ type: "refused", reason: decided.refused });
          // It hangs up once it has read this.
          return yield* Effect.never;
        }
        const offered = pin === null ? yield* ownTls.offered : undefined;
        letIn(decided.id);
        const { version, updates = null, notUpdated } = hello;
        yield* ask(
          store.runs(known.key, {
            version,
            updates,
            notUpdated: notUpdated === undefined ? undefined : plainProblem(notUpdated),
          }),
        );
        yield* open.enter(decided.id, known, link);
        // Before an agent wants to work there, or a newer version of its program.
        yield* daemon?.ahead ?? Effect.void;
        yield* files.ahead("loft", hello);
        yield* isRenewed ? tellTaken : Effect.void;
        if (offered !== undefined) {
          say({ type: "pin", pin: offered });
        }
        // The computer calls the next server, and both have it until this one has ended. Or it calls this one again, and
        // knows it by the key of now: the one before is good for nothing then, whoever has it.
        yield* Effect.raceFirst(stopping.begun, ownTls.changedFrom(met));
        say({ type: "another" });
        return yield* Effect.never;
      });
      yield* Effect.raceAllFirst([hearing, working, Deferred.await(over)]);
    }).pipe(Effect.scoped);

    yield* Effect.raceFirst(talking, speaking);
  });
});
