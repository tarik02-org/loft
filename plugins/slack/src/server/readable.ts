import type { ChatPerson } from "@loft/plugin-chat/contract/Chat";
import { calledOf } from "@loft/domain/Who";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

// Slack's own text, as Markdown: https://docs.slack.dev/messaging/formatting-message-text. In it `&`, `<` and `>` are
// written as entities, and what is between `<` and `>` is Slack's: somebody, a channel or a link.

const TOKEN = /<([^<>]+)>/g;
/** Only somebody, a channel or a group: other text may have such signs of its own. */
const NAMED = /<([@#!][^<>\s]+)>/g;
/** Blocks and spans of code, whose signs mean nothing. */
const CODE = /(```[\s\S]*?```|`[^`\n]+`)/;

const unescaped = (text: string) => text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
/** Slack has one sign where Markdown has two. Within a word they are only signs. */
const strong = (text: string) =>
  text
    .replaceAll(/(?<![\w*])\*(?![\s*])([^*\n]*[^\s*])\*(?![\w*])/g, "**$1**")
    .replaceAll(/(?<![\w~])~(?![\s~])([^~\n]*[^\s~])~(?![\w~])/g, "~~$1~~");

const splitAt = (text: string): readonly [string, string | undefined] => {
  const at = text.indexOf("|");
  return at === -1 ? [text, undefined] : [text.slice(0, at), text.slice(at + 1)];
};

export interface Reading<E> {
  /** The ID of the bot itself, whose mention is left out: that a message is for it, it knows. */
  readonly self: string;
  readonly who: (id: string) => Effect.Effect<ChatPerson, E>;
}

/** Those whom something of Slack's names, in its texts or by the `user_id` of a part, however deep. */
const idsIn = (value: unknown): ReadonlyArray<string> =>
  typeof value === "string"
    ? [...value.matchAll(/<@(\w+)(?:\|[^<>]*)?>/g)].flatMap(([, id]) => id ?? [])
    : typeof value === "object" && value !== null
      ? Object.entries(value).flatMap(([name, one]) =>
          name === "user_id" && typeof one === "string" ? [one] : idsIn(one),
        )
      : [];

/** Reads the texts of a message, for an agent. People are called by their names, as far as Slack says them. */
export const readerOf = Effect.fnUntraced(function* <E>(message: unknown, { self, who }: Reading<E>) {
  const found = yield* Effect.forEach(
    new Set(idsIn(message).filter((id) => id !== self)),
    (id) => Effect.option(Effect.map(who(id), ({ known }) => [id, calledOf(known)] as const)),
    { concurrency: 4 },
  );
  const names = new Map(found.flatMap(Option.toArray));
  const tokenOf = (inner: string, isCode: boolean): string => {
    const [said, label] = splitAt(inner);
    if (said.startsWith("@")) {
      const id = said.slice(1);
      return `@${names.get(id) ?? label ?? id}`;
    }
    if (said.startsWith("#")) {
      return `#${label === undefined || label === "" ? said.slice(1) : label}`;
    }
    if (said.startsWith("!")) {
      // `!here`, `!subteam^S0AC|@crew`, `!date^…|12 May`.
      return label ?? `@${said.slice(1).split("^")[0] ?? ""}`;
    }
    return label === undefined || label === said || isCode ? said : `[${label}](${said})`;
  };
  const withoutSelf = (text: string) => text.replaceAll(new RegExp(`<@${self}(?:\\|[^<>]*)?>[ \\t]*`, "g"), "");
  const read = (text: string, outsideOfCode: (part: string) => string, token: RegExp) =>
    withoutSelf(text)
      .split(CODE)
      .map((part, index) => {
        const isCode = index % 2 === 1;
        return unescaped(
          (isCode ? part : outsideOfCode(part)).replaceAll(token, (_whole, inner: string) => tokenOf(inner, isCode)),
        );
      })
      .join("")
      .trim();
  return {
    /** Slack's own text. */
    own: (text: string) => read(text, strong, TOKEN),
    /** What is Markdown already, but for whom and what it names. */
    markdown: (text: string) => read(text, (part) => part, NAMED),
    plain: (text: string) => unescaped(text).trim(),
  };
});
export type Reader = Effect.Success<ReturnType<typeof readerOf>>;
