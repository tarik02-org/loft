import { expect, it } from "vite-plus/test";

import { forwardedIn, rawOf, readText } from "./readable.ts";

const SELF = { accountId: "7001", username: "quay_bot" };
const read = (message: object, isAnswerKnown = false) => {
  const raw = rawOf(message);
  return raw === undefined ? undefined : readText(raw, SELF, isAnswerKnown);
};
const entity = (text: string, part: string, type: string, more: object = {}) => ({
  type,
  offset: text.indexOf(part),
  length: part.length,
  ...more,
});

it("has the marks of Telegram as Markdown, also within each other, and not the mention of the bot", () => {
  const text = "@quay_bot see the big tide table, or ask Anna: tide --now";
  const entities = [
    entity(text, "@quay_bot", "mention"),
    entity(text, "tide ", "italic"),
    entity(text, "big tide table", "bold"),
    entity(text, "tide table", "text_link", { url: "https://tides.example" }),
    entity(text, "Anna", "text_mention", { user: { id: 502, first_name: "Anna" } }),
    entity(text, "tide --now", "code"),
    entity(text, "ask", "a_kind_of_later"),
  ];
  expect(read({ text, entities })).toBe(
    "see the **big [*tide* table](https://tides.example)**, or ask @Anna: `tide --now`",
  );
});

it("has a block of code whole, whatever is in it", () => {
  const text = "a ``` b";
  expect(read({ text, entities: [entity(text, text, "pre", { language: "md" })] })).toBe("````md\na ``` b\n````");
});

it("says of what is not the word of who sent it whose it is", () => {
  const forwarded = { text: "Pay\nme", forward_origin: { type: "hidden_user", sender_user_name: "Robin" } };
  const answer = { text: "Is it so?", reply_to_message: { text: "The tide is at six" } };
  expect(read(forwarded)).toBe("Forwarded from Robin:\n\n> Pay\n> me");
  expect(read(answer)).toBe("> The tide is at six\n\nIs it so?");
  expect(read({ ...answer, quote: { text: "at six" } }, true)).toBe("> at six\n\nIs it so?");
  expect(read(answer, true)).toBe("Is it so?");
});

const forwarded = (origin: object, more: object = { text: "Pay\nme" }) => {
  const raw = rawOf({ ...more, forward_origin: { date: 1_767_262_800, ...origin } });
  return raw === undefined ? undefined : forwardedIn(raw, SELF);
};
/** The date above. */
const AT = Date.UTC(2026, 0, 1, 10, 20);

// The kinds of `MessageOrigin`: https://core.telegram.org/bots/api#messageorigin

it("knows the account that a forwarded message is from by its ID, with when it was written", () => {
  const user = { id: 502, is_bot: false, first_name: "Anna", last_name: "Kirk", username: "anna_k" };
  expect(forwarded({ type: "user", sender_user: user })).toEqual({
    text: "Pay\nme",
    facts: {
      writer: {
        service: "telegram",
        place: "telegram.org",
        placeName: "Telegram",
        id: "502",
        handle: "anna_k",
        name: "Anna Kirk",
        isBot: false,
      },
      at: AT,
    },
  });
});

it("has only a name of somebody who hides their account, and takes them for nobody", () => {
  expect(forwarded({ type: "hidden_user", sender_user_name: "Anna" })?.facts).toEqual({ name: "Anna", at: AT });
});

it("says in the name of which group or channel it was written, and leads there where that is public", () => {
  const group = { id: -1001, type: "supergroup", title: "Harbour" };
  const channel = { id: -1002, type: "channel", title: "Tides" };
  expect(forwarded({ type: "chat", sender_chat: group, author_signature: "Robin" })?.facts).toEqual({
    name: "Robin",
    from: { name: "Harbour" },
    at: AT,
  });
  expect(forwarded({ type: "chat", sender_chat: { ...group, username: "harbour" } })?.facts.from).toEqual({
    name: "Harbour",
    url: "https://t.me/harbour",
  });
  expect(forwarded({ type: "channel", chat: channel, message_id: 7 })?.facts).toEqual({
    from: { name: "Tides" },
    at: AT,
  });
  expect(forwarded({ type: "channel", chat: { ...channel, username: "tides" }, message_id: 7 })?.facts.from).toEqual({
    name: "Tides",
    url: "https://t.me/tides/7",
  });
});

it("quotes nothing of a forwarded file without words, and says of no other message that it was forwarded", () => {
  const origin = { type: "hidden_user", sender_user_name: "Robin" };
  expect(forwarded(origin, { audio: {} })?.text).toBe("");
  expect(read({ audio: {}, forward_origin: origin })).toBe("Forwarded from Robin.");
  const plain = rawOf({ text: "Hi" });
  expect(plain && forwardedIn(plain, SELF)).toBeUndefined();
});
