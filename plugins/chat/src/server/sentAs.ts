import { CHAT } from "../contract/Chat.ts";
import { TieId } from "./store/ties.ts";

/** The key of a message in its thread, by which its place outside is known again. */
export const keyOf = (tie: TieId, message: string): string => `${tie}:${message}`;
/** What the thread calls it. */
export const sentAsOf = (tie: TieId, message: string): string => `${CHAT}:${keyOf(tie, message)}`;

const SENT_AS = new RegExp(`^${CHAT}:(?<key>(?<tie>[^:]+):(?<message>[^:]+))$`);
export function sentFrom(sentAs: string) {
  const { key, tie, message } = SENT_AS.exec(sentAs)?.groups ?? {};
  return key === undefined || tie === undefined || message === undefined
    ? undefined
    : { key, tie: TieId.make(tie), message };
}
