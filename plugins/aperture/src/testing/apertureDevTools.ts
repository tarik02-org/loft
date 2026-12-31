import * as JsonText from "@loft/utils/JsonText";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";

const Asked = Schema.Struct({
  id: Schema.Int,
  method: Schema.String,
  params: Schema.Struct({ credential: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)) }),
});
const decodeAsked = Schema.decodeUnknownSync(Schema.fromJsonString(Asked));

/** What the DevTools of a tab hold for its page. */
export interface FakeKey {
  readonly target: string;
  /** Those that it has now, as the DevTools say them. */
  credentials: ReadonlyArray<Readonly<Record<string, Schema.Json>>>;
  /** Has the page make one, or sign in with the one that is there. */
  readonly use: (made?: Readonly<Record<string, Schema.Json>>) => void;
}

/** The DevTools of tabs, as far as Loft holds a key for passkeys in them. */
export const makeDevTools = () => {
  const keys: Array<FakeKey> = [];
  const take = Effect.fnUntraced(function* (target: string, socket: Socket.Socket) {
    const pull = yield* Socket.readerString(socket);
    const { write } = yield* socket.writer;
    const said = yield* Queue.unbounded<string>();
    yield* Queue.take(said).pipe(Effect.flatMap(write), Effect.forever, Effect.ignore, Effect.forkScoped);
    const say = (message: object) => Queue.offerUnsafe(said, JsonText.of(message));
    const key: FakeKey = {
      target,
      credentials: [],
      use: (made) => {
        key.credentials =
          made === undefined
            ? key.credentials.map(({ signCount, ...one }) =>
                Object.assign(one, { signCount: Number(signCount) < 0 ? -1 : Number(signCount) + 1 }),
              )
            : [...key.credentials, made];
        say({ method: made === undefined ? "WebAuthn.credentialAsserted" : "WebAuthn.credentialAdded", params: {} });
      },
    };
    keys.push(key);
    yield* pull.pipe(
      Effect.tap((frames) =>
        Effect.sync(() => {
          for (const { id, method, params } of frames.map((frame) => decodeAsked(frame))) {
            if (params.credential !== undefined) {
              key.credentials = [...key.credentials, params.credential];
            }
            say({
              id,
              result:
                method === "WebAuthn.addVirtualAuthenticator"
                  ? { authenticatorId: "key" }
                  : method === "WebAuthn.getCredentials"
                    ? { credentials: key.credentials }
                    : {},
            });
          }
        }),
      ),
      Effect.forever,
      Effect.ignore,
    );
  });
  return { keys, take };
};
