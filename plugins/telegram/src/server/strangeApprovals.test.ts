import { longestWhole, STRANGE, strangeApprovals } from "@loft/plugin-chat/testing/strangeApprovals";
import { expect, it } from "@effect/vitest";
import * as ChatThread from "effect/chat/ChatThread";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { MIRA, startTelegram, TOKEN } from "../testing/fakeTelegram.ts";
import { TelegramAddress, telegramWith } from "./telegram.ts";

const decode = Schema.decodeUnknownSync(
  Schema.Struct({
    text: Schema.String,
    entities: Schema.Array(Schema.Struct({ type: Schema.String, offset: Schema.Int, length: Schema.Int })),
  }),
);
/** What is code in it, in which Telegram looks for nothing, and what else is more than text. */
const drawnFrom = (params: unknown) => {
  const { text, entities } = decode(params);
  const isCode = ({ type }: (typeof entities)[number]) => type === "code" || type === "pre";
  return {
    code: entities.filter(isCode).map(({ offset, length }) => text.slice(offset, offset + length)),
    signs: entities.filter((one) => !isCode(one)).map(({ type }) => type),
  };
};

const PLACE = ChatThread.make("telegram", String(MIRA.id));
const speaking = Effect.gen(function* () {
  const telegram = yield* startTelegram();
  const { adapter } = yield* Effect.provideService(
    telegramWith(Redacted.make(TOKEN)),
    TelegramAddress,
    telegram.origin,
  );
  return { telegram, adapter };
});

it.live("tells Telegram all that others have named in an approval as it is, and as nothing more", () =>
  Effect.gen(function* () {
    const { telegram, adapter } = yield* speaking;
    yield* Effect.forEach(strangeApprovals(adapter.descriptor), (markdown) => adapter.post(PLACE, { markdown }));
    const sent = telegram.askedFor("sendMessage").map(drawnFrom);
    expect(sent).toEqual(STRANGE.map((code) => ({ code, signs: [] })));
  }).pipe(Effect.scoped, Effect.provide(FetchHttpClient.layer)),
);

it.live("has room in Telegram for the longest approval that it shows as a whole, also once that has ended", () =>
  Effect.gen(function* () {
    const { adapter } = yield* speaking;
    const { length, first, ended } = longestWhole(adapter.descriptor);
    const { id } = yield* adapter.post(PLACE, first);
    yield* adapter.edit(PLACE, id, ended);
    expect(length).toBeGreaterThan(1500);
  }).pipe(Effect.scoped, Effect.provide(FetchHttpClient.layer)),
);
