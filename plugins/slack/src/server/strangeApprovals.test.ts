import { drawnFrom, longestWhole, STRANGE, strangeApprovals } from "@loft/plugin-chat/testing/strangeApprovals";
import * as SlackChat from "@effect/chat-slack/SlackChat";
import { expect, it } from "@effect/vitest";
import * as Chat from "effect/chat/Chat";
import { Registry } from "effect/chat/ChatAdapter";
import * as ChatThread from "effect/chat/ChatThread";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { PLUGIN } from "../Workspace.ts";
import { BOT_TOKEN, startSlack, TEAM } from "../testing/fakeSlack.ts";
import { SlackHttp, slackHttpAt } from "./slackHttp.ts";

const blocksOf = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Tuple([Schema.Struct({ type: Schema.Literal("markdown"), text: Schema.String })])),
);

const PLACE = ChatThread.make("slack", `${TEAM}/D0MIRA`);
const speaking = Effect.gen(function* () {
  const slack = yield* startSlack();
  const http = Context.get(yield* Layer.build(slackHttpAt(`${slack.origin}/`)), SlackHttp);
  const services = yield* Layer.build(
    SlackChat.layer({ botToken: Redacted.make(BOT_TOKEN), teamId: TEAM }).pipe(
      Layer.provideMerge(Chat.layer),
      Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
    ),
  );
  return { slack, adapter: yield* Context.get(services, Registry).get(PLUGIN) };
});

it.live("tells Slack all that others have named in an approval as it is, and as nothing more", () =>
  Effect.gen(function* () {
    const { slack, adapter } = yield* speaking;
    yield* Effect.forEach(strangeApprovals(adapter.descriptor), (markdown) => adapter.post(PLACE, { markdown }));
    const sent = slack.asked.flatMap(({ method, form }) => (method === "chat.postMessage" ? [form] : []));
    expect(sent.map(({ blocks }) => drawnFrom(blocksOf(blocks)[0].text))).toEqual(
      STRANGE.map((code) => ({ code, signs: [] })),
    );
    // By this Slack decides whom a message calls.
    expect(sent.map(({ text }) => text).join("\n")).not.toMatch(/<[@!]/);
  }).pipe(Effect.scoped, Effect.provide(FetchHttpClient.layer)),
);

it.live("has room in Slack for the longest approval that it shows as a whole, also once that has ended", () =>
  Effect.gen(function* () {
    const { adapter } = yield* speaking;
    const { length, first, ended } = longestWhole(adapter.descriptor);
    const { id } = yield* adapter.post(PLACE, first);
    yield* adapter.edit(PLACE, id, ended);
    expect(length).toBeGreaterThan(1500);
  }).pipe(Effect.scoped, Effect.provide(FetchHttpClient.layer)),
);
