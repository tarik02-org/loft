import type { CredentialRef } from "@loft/domain/Credential";
import { followConnections } from "@loft/plugin-chat/contract/connectionRows";
import { Keychain } from "@loft/plugin/server/Keychain";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SecureRandom from "effect/crypto/SecureRandom";
import type * as HttpClient from "effect/http/HttpClient";

import { BotId, connectionOf, TelegramProblem } from "../Bot.ts";
import type { SaveBot, TelegramBot } from "../Bot.ts";
import { Bots } from "./Bots.ts";
import { BotStore } from "./BotStore.ts";
import type { StoredBot } from "./BotStore.ts";
import { telegramWith, webhookOf, whoIsBot } from "./telegram.ts";
import type { TelegramAddress, BotAccount } from "./telegram.ts";
import { sentElsewhere, troubleOf } from "./trouble.ts";
import type { Trouble } from "./trouble.ts";

const problem = (detail: string) => new TelegramProblem({ detail });

const shownOf = ({ version: _version, isHeard: _isHeard, needsPerson, ...bot }: StoredBot): TelegramBot => ({
  ...bot,
  problem: needsPerson ? bot.problem : null,
});

/** Whose a token is, if Loft can hear that bot. */
const checked = Effect.fnUntraced(
  function* (ref: CredentialRef) {
    const { read } = yield* Keychain;
    const { token } = yield* Effect.catchTag(read(ref), "CredentialMissing", ({ message }) => problem(message));
    const telegram = yield* telegramWith(token);
    const account = yield* whoIsBot(telegram);
    const host = yield* webhookOf(telegram);
    return host === undefined ? account : yield* problem(sentElsewhere(host));
  },
  Effect.scoped,
  Effect.catchTag("ChatError", (error) => problem(troubleOf(error).problem)),
);

export const makeBots = Effect.fn("makeBots")(function* () {
  const store = yield* BotStore;
  const { list } = store;
  const random = yield* SecureRandom.SecureRandom;
  const turnedOff = yield* TurnedOff;
  const services = yield* Effect.context<Keychain | HttpClient.HttpClient | TelegramAddress>();

  const { changes, stirring } = yield* followConnections({ list, broken: "The bots of Telegram were not looked for" });

  const save = Effect.fn("Bots.save")(function* ({ id, zoneId, token, keptDays }: SaveBot) {
    const all = yield* list;
    const before = id === null ? undefined : all.find((one) => one.id === id);
    if (id !== null && before === undefined) {
      return yield* problem("This bot was removed");
    }
    const { accountId, username, name, hearsMentions } = yield* checked(token);
    if (before !== undefined && accountId !== before.accountId) {
      return yield* problem(`This is the token of @${username}, and not of @${before.username}`);
    }
    if (before === undefined && all.some((one) => one.accountId === accountId)) {
      return yield* problem(`@${username} is here already. Change that one.`);
    }
    const written = store.write({
      id: before?.id ?? BotId.make(yield* random.uuidV4()),
      accountId,
      username,
      name,
      zoneId,
      token,
      keptDays,
      hearsMentions,
      version: before?.version ?? null,
    });
    const saved = yield* stirring(written);
    return saved === undefined
      ? yield* problem("Somebody else has just changed this. Look at it again.")
      : shownOf(saved);
  }, Effect.provideContext(services));

  const shown = Effect.map(list, (all) => all.map(shownOf));

  const remove = Effect.fn("Bots.remove")(function* (id: BotId) {
    const gone = (yield* list).find((one) => one.id === id);
    yield* stirring(store.remove(id));
    yield* gone === undefined ? Effect.void : turnedOff.forget(connectionOf(gone));
  });

  const heard = Effect.fn("Bots.heard")((id: BotId) => stirring(store.heard(id)));

  const notHeard = Effect.fn("Bots.notHeard")((id: BotId, why: Trouble) => stirring(store.notHeard(id, why)));

  const isNow = Effect.fn("Bots.isNow")((id: BotId, account: BotAccount) => stirring(store.setAccount(id, account)));

  return Bots.of({ list, changes, shown, save, remove, heard, notHeard, isNow });
});

export const BotsLive = Layer.effect(Bots, makeBots());
