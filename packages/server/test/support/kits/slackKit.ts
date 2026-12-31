import { OWN_STORE } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import { NO_ZONE } from "@loft/domain/Zones";
import { makeSlackPlugin } from "@loft/plugin-slack/server/plugin";
import { Workspaces } from "@loft/plugin-slack/server/Workspaces";
import { SIGNING_SECRET, startSlack } from "@loft/plugin-slack/testing/fakeSlack";
import type { SaveWorkspace } from "@loft/plugin-slack/Workspace";
import type { Plugin } from "@loft/plugin/Plugin";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Mac from "effect/crypto/Mac";
import * as Hex from "effect/encoding/Hex";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { makeKeychain } from "../../../src/keychain/keychain.ts";
import { Plugins } from "../../../src/plugins/Plugins.ts";
import { lettingOut } from "../lettingOut.ts";
import { utf8 } from "../plain.ts";
import { makeChats } from "./plainChats.ts";

interface SlackKit {
  readonly chats: Omit<ReturnType<typeof makeChats>, "plugin">;
  readonly plugins: ReadonlyArray<Plugin>;
  readonly workspaces: Effect.Effect<Workspaces["Service"]>;
}
/** A made-up Slack, with a server's plugins for it. */
export const makeSlackKit = Effect.gen(function* () {
  const slack = yield* startSlack();
  const chats = makeChats();
  const slackPlugin = makeSlackPlugin(`${slack.origin}/`);
  const app = lettingOut([slackPlugin], Workspaces, "slacks");
  const kit: SlackKit = {
    chats,
    plugins: [chats.plugin, slackPlugin, app.plugin],
    workspaces: app.services,
  };
  return kit;
});

let made = 0;
/** Only the server uses them, so they are in no zone. */
export const secretOf = Effect.fnUntraced(function* (value: string) {
  made += 1;
  return yield* (yield* makeKeychain()).create({
    store: OWN_STORE,
    name: `slack-${made}`,
    description: "",
    zones: NO_ZONE,
    value: { _tag: "Secret", value },
  });
});

export const byWebhook = (
  zoneId: SaveWorkspace["zoneId"],
  botToken: CredentialRef,
  hookKey: string | null = null,
): SaveWorkspace => ({
  id: null,
  zoneId,
  botToken,
  hears: { _tag: "Webhook", hookKey, signingSecret: Redacted.make(SIGNING_SECRET) },
});

interface Signing {
  readonly secret?: string;
  /** How long ago it was signed, in seconds. */
  readonly ago?: number;
}
/** Sends it to the address of a workspace, signed as Slack signs. */
export const sendSigned = Effect.fnUntraced(function* (
  key: string,
  body: object | string,
  { secret = SIGNING_SECRET, ago = 0 }: Signing = {},
) {
  const isForm = typeof body === "string";
  const text = isForm ? body : JSON.stringify(body);
  const time = String(Math.floor((yield* Clock.currentTimeMillis) / 1000) - ago);
  const signature = yield* Effect.gen(function* () {
    const mac = yield* Mac.Mac;
    return Hex.encode(yield* mac.sign(yield* Mac.key(Mac.hmacSha256, utf8(secret)), utf8(`v0:${time}:${text}`)));
  }).pipe(Effect.provide(NodeCrypto.layer));
  const request = new Request(`http://loft.test/api/hooks/slack/${key}`, {
    method: "POST",
    headers: {
      "content-type": isForm ? "application/x-www-form-urlencoded" : "application/json",
      "x-slack-request-timestamp": time,
      "x-slack-signature": `v0=${signature}`,
    },
    body: text,
  });
  const { hooks } = yield* Plugins;
  const response = HttpServerResponse.toWeb(
    yield* hooks
      .answer("slack", key)
      .pipe(
        Effect.provideService(HttpServerRequest.HttpServerRequest, HttpServerRequest.fromWeb(request)),
        Effect.provideService(HttpServerRequest.ParsedSearchParams, {}),
      ),
  );
  return { status: response.status, text: yield* Effect.promise(() => response.text()) };
});
