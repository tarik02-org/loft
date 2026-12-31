import type { ChatError } from "effect/chat/ChatError";

import { CREDENTIAL } from "./telegram.ts";

export interface Trouble {
  /** In words for a person. */
  readonly problem: string;
  /** Whether it stays so until somebody does something. */
  readonly needsPerson: boolean;
}

/** Another one asks for what the bot hears, or Telegram sends it to a webhook. */
export const isConflict = ({ reason }: ChatError): boolean => reason.detail === "conflict";

export const sentElsewhere = (host: string) =>
  `Telegram sends what this bot hears to ${host}. Turn that off there, or make another bot for Loft.`;

/** Why Telegram does not answer as it should. */
export const troubleOf = ({ reason }: ChatError): Trouble => {
  const { detail = "" } = reason;
  if (reason._tag === "Unauthenticated") {
    return {
      needsPerson: true,
      problem: detail.startsWith(CREDENTIAL)
        ? `Token: ${detail.slice(CREDENTIAL.length + 2)}`
        : "Telegram does not know this token. @BotFather shows the one that is good now.",
    };
  }
  return reason._tag === "Forbidden" || reason._tag === "InvalidRequest"
    ? { needsPerson: true, problem: `Telegram refuses it: ${detail}` }
    : { needsPerson: false, problem: "Telegram can't be reached" };
};
