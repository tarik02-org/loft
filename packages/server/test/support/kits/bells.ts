import type {
  HookAddress,
  HookAnswer,
  HookRequest,
  ListedHook,
  PluginHook,
  Refusals,
  Shows,
} from "@loft/plugin/server/Hook";
import { Hooks } from "@loft/plugin/server/Hooks";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Mac from "effect/crypto/Mac";
import * as Hex from "effect/encoding/Hex";

import { utf8 } from "../plain.ts";

const keyOf = (n: number) => `0a1b2c3d-0000-4000-8000-00000000000${n}`;
const signed = { _tag: "Signature", header: "X-Bell-Signature", prefix: "sha256=", encoding: "hex" } as const;
export const SECRET = "s1gn-0f-the-bell";

const shown = (proof: Extract<Shows, { _tag: "Proof" }>["proof"], secret: Option.Option<string>): Shows => ({
  _tag: "Proof",
  proof,
  secret: Option.map(secret, (value) => Redacted.make(value)),
});
/** Each with the key in its address. */
export const BELLS = {
  open: { key: keyOf(1), shows: { _tag: "Address" } },
  signed: { key: keyOf(2), shows: shown(signed, Option.some(SECRET)) },
  token: { key: keyOf(3), shows: shown({ _tag: "Token", header: "X-Bell-Token" }, Option.some(SECRET)) },
  closed: { key: keyOf(4), shows: shown(signed, Option.none()) },
  empty: { key: keyOf(5), shows: shown({ _tag: "Token", header: "X-Bell-Token" }, Option.some("")) },
  busy: { key: keyOf(6), shows: { _tag: "Address" } },
} as const satisfies Readonly<Record<string, { readonly key: string; readonly shows: Shows }>>;
type Bell = keyof typeof BELLS;

/** What a request of the bells has where they sign it. */
export const signatureOf = Effect.fnUntraced(function* (body: string, secret = SECRET) {
  const mac = yield* Mac.Mac;
  const key = yield* Mac.key(Mac.hmacSha256, utf8(secret));
  return `sha256=${Hex.encode(yield* mac.sign(key, utf8(body)))}`;
}, Effect.provide(NodeCrypto.layer));

/** What the plugin says, as the request wishes. */
const ANSWERS: ReadonlyMap<string, HookAnswer> = new Map([
  ["ignored", { _tag: "Ignored" }],
  ["unreadable", { _tag: "Unreadable" }],
  ["many", { _tag: "TooMany" }],
]);

/** Rings for requests from outside, and keeps what it has heard. */
export function makeBells(name = "bell") {
  const looked: Array<string> = [];
  const rung: Array<HookRequest & { readonly bell: Bell }> = [];
  const refused: Array<Refusals & { readonly bell: Bell }> = [];
  const bells = Object.keys(BELLS) as ReadonlyArray<Bell>;
  const addressOf = (bell: Bell): HookAddress => ({
    shows: BELLS[bell].shows,
    receive: (request) =>
      Effect.sync(() => {
        rung.push({ ...request, bell });
        return ANSWERS.get(request.query["answer"] ?? "") ?? { _tag: "Taken", told: { ring: rung.length } };
      }),
    refused: (refusals) =>
      Effect.sync(() => {
        refused.push({ ...refusals, bell });
      }),
  });
  const hook: PluginHook = {
    name,
    longest: 1000,
    find: (key) =>
      Effect.sync(() => {
        looked.push(key);
        const bell = bells.find((one) => BELLS[one].key === key);
        return bell === undefined ? undefined : addressOf(bell);
      }),
    list: Effect.succeed(
      bells.map((bell): ListedHook => ({
        id: bell,
        kindName: "Bell",
        name: bell,
        shows: BELLS[bell].shows,
        row: bell,
        createdAt: 1000,
        uses: [{ at: 2000, threadId: null }],
      })),
    ),
  };
  const plugin = ServerPlugin.make({
    id: "bells",
    name: "Bells",
    description: "Rings.",
    layer: Hooks.addMade(Effect.succeed(hook)),
  });
  return { hook, plugin, looked, rung, refused };
}
