import { Server, ServerCredentials, status } from "@grpc/grpc-js";
import type { handleUnaryCall } from "@grpc/grpc-js";
import type { CredentialRef } from "@loft/domain/Credential";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FiberSet from "effect/FiberSet";
import type * as Redacted from "effect/Redacted";
import * as ProtobufReader from "effect/protobuf/ProtobufReader";
import * as ProtobufWriter from "effect/protobuf/ProtobufWriter";

import { NotOpened, openAge } from "./ageKeys.ts";
import { AgentNotServed } from "./SshAgent.ts";

// The key service of `sops`, `keyservice.proto` there: as much of it as opening takes. A file's key goes to the program,
// and the `age` key stays here. New files are encrypted without us, as that takes the public key alone.

/** Far more than the key of a file. */
const LONGEST_REQUEST = 64 * 1024;
const KEY = 1;
const ENCRYPTED = 2;
const OPENED = 1;
const AGE = 6;
const RECIPIENT = 1;
/** The key of a file has 32 bytes, and a part of one that several share a byte more. */
const LONGEST_KEY = 64;

interface FileKeyOpener {
  readonly ref: CredentialRef;
  readonly identity: Redacted.Redacted;
  readonly recipient: string;
}
/** Decides about each file, however long that takes: `sops` waits. It gets the key as it is in the file, and once opened. */
export type MayOpen = (ref: CredentialRef, encrypted: string, key: Uint8Array) => Effect.Effect<boolean>;

interface Wanted {
  /** Nothing for a key of another kind. */
  readonly recipient: string | undefined;
  readonly encrypted: string;
}

/** What a message has in a field, or nothing. */
const fieldOf = (message: Uint8Array | undefined, number: number): Uint8Array | undefined => {
  let found: Uint8Array | undefined;
  const reader = ProtobufReader.make(message ?? new Uint8Array());
  while (!reader.isDone()) {
    const tag = reader.tag();
    if (ProtobufReader.fieldNumber(tag) === number && ProtobufReader.wireType(tag) === ProtobufReader.WireType.Len) {
      found = reader.bytesView();
    } else {
      reader.skip(tag);
    }
  }
  return found;
};
const textOf = (bytes: Uint8Array | undefined) => (bytes === undefined ? undefined : new TextDecoder().decode(bytes));

const readRequest = (request: Uint8Array): Wanted => ({
  recipient: textOf(fieldOf(fieldOf(fieldOf(request, KEY), AGE), RECIPIENT)),
  encrypted: textOf(fieldOf(request, ENCRYPTED)) ?? "",
});
const writeAnswer = (key: Uint8Array): Buffer =>
  Buffer.from(ProtobufWriter.make().tag(OPENED, ProtobufWriter.WireType.Len).bytes(key).finish());

const NO_KEY = { code: status.NOT_FOUND, details: "Loft gave this command no key that opens it" };
const REFUSED = { code: status.PERMISSION_DENIED, details: "It was not allowed" };

/**
 * A key service at a socket, until the scope closes: whoever reaches the socket can have the key of a file opened that
 * `mayOpen` lets them, and cannot get the `age` keys.
 */
export const serveSopsKeys = Effect.fn("serveSopsKeys")(function* (
  path: string,
  openers: ReadonlyArray<FileKeyOpener>,
  mayOpen: MayOpen,
) {
  const fork = yield* FiberSet.makeRuntime<never, Uint8Array | undefined, NotOpened>();
  const opened = Effect.fnUntraced(function* ({ recipient, encrypted }: Wanted) {
    const opener = openers.find((one) => one.recipient === recipient);
    if (opener === undefined) {
      return yield* new NotOpened({ message: NO_KEY.details });
    }
    const key = yield* openAge(opener.identity, encrypted);
    if (key.length > LONGEST_KEY) {
      return yield* new NotOpened({ message: "This is no key of a file" });
    }
    return (yield* mayOpen(opener.ref, encrypted, key)) ? key : undefined;
  });
  const decrypt: handleUnaryCall<Wanted, Uint8Array> = (call, answer) => {
    const fiber = fork(opened(call.request));
    call.on("cancelled", () => {
      fiber.interruptUnsafe();
    });
    fiber.addObserver((exit) => {
      if (Exit.isFailure(exit)) {
        answer(NO_KEY);
      } else if (exit.value === undefined) {
        answer(REFUSED);
      } else {
        answer(null, exit.value);
      }
    });
  };
  const server = yield* Effect.acquireRelease(
    Effect.sync(() => new Server({ "grpc.max_receive_message_length": LONGEST_REQUEST })),
    (one) =>
      Effect.sync(() => {
        one.forceShutdown();
      }),
  );
  server.addService(
    {
      Decrypt: {
        path: "/KeyService/Decrypt",
        requestStream: false,
        responseStream: false,
        requestSerialize: () => Buffer.alloc(0),
        requestDeserialize: readRequest,
        responseSerialize: writeAnswer,
        responseDeserialize: (bytes: Buffer) => bytes,
      },
    },
    { Decrypt: decrypt },
  );
  yield* Effect.callback<void, AgentNotServed>((resume) => {
    server.bindAsync(`unix:${path}`, ServerCredentials.createInsecure(), (error) => {
      resume(error === null ? Effect.void : Effect.fail(new AgentNotServed({ message: error.message })));
    });
  });
});
