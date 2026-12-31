import * as SlackChat from "@effect/chat-slack/SlackChat";
import * as Effect from "effect/Effect";

import { allIn, fieldsOf, listIn, textIn } from "./fields.ts";
import type { Fields } from "./fields.ts";
import { readerOf } from "./readable.ts";
import type { Reader, Reading } from "./readable.ts";

// What a message of an app shows, as Markdown. Slack shows its `blocks` in place of its `text`, and its `attachments`
// below: https://docs.slack.dev/reference/block-kit/blocks and
// https://docs.slack.dev/legacy/legacy-messaging/legacy-secondary-message-attachments

/** Some of it, or the kind of something that cannot be read. */
type Piece = { readonly text: string } | { readonly unread: string };
type Pieces = ReadonlyArray<Piece>;

const said = (text: string | undefined): Pieces =>
  text === undefined || text.trim() === "" ? [] : [{ text: text.trim() }];
const unread = (type: unknown): Pieces => [
  { unread: typeof type === "string" && /^\w{1,40}$/.test(type) ? type : "unknown" },
];
const textsOf = (pieces: Pieces) => pieces.flatMap((piece) => ("text" in piece ? [piece.text] : []));
/** What can be read of these as one, and what cannot. */
const together = (pieces: Pieces, join: (texts: ReadonlyArray<string>) => string): Pieces => [
  ...said(join(textsOf(pieces))),
  ...pieces.filter((piece) => "unread" in piece),
];
const inOneLine = (text: string) => text.replaceAll(/\s*\n\s*/g, " ");
const asRow = (text: string) => `- ${text.replaceAll("\n", "\n  ")}`;

const linkTo = (words: string, url: string | undefined): string =>
  url === undefined || !/^(https?:\/\/|mailto:)\S+$/.test(url)
    ? words
    : `[${inOneLine(words).replaceAll(/[[\]]/g, "\\$&")}](${url.replaceAll("(", "%28").replaceAll(")", "%29")})`;

const SELF = "U0";
/** The library renders this for messages of the bot itself, so it is told that this is one. */
const richTextOf = (block: Fields): string => {
  const event = { type: "message", channel: "C0", user: SELF, ts: "1.0", text: "", blocks: [block] };
  const [read] = SlackChat.normalize(
    { type: "event_callback", team_id: "T0", event },
    { teamId: "T0", botUserId: SELF },
  );
  return read?._tag === "MessageCreated" ? read.message.text : "";
};

const makeShowing = (read: Reader) => {
  /** A text with its type, or one of before there were such. */
  const textOf = (value: unknown): string => {
    const { type, text } = typeof value === "string" ? { type: "mrkdwn", text: value } : fieldsOf(value);
    return typeof text !== "string" ? "" : type === "mrkdwn" ? read.own(text) : read.plain(text);
  };
  const imageOf = (image: Fields, url = textIn(image, "image_url")): Pieces => {
    const [title, alt] = [textOf(image["title"]), read.plain(textIn(image, "alt_text") ?? "")];
    const words = [title, alt].filter((one, index, all) => one !== "" && all.indexOf(one) === index).join(", ");
    return said(
      words === "" && url === undefined ? "" : `Image: ${linkTo(words === "" ? "without words" : words, url)}`,
    );
  };
  const buttonOf = (button: Fields): Pieces => {
    const [words, url] = [inOneLine(textOf(button["text"])), textIn(button, "url")];
    return words === "" ? [] : said(url === undefined ? `Button: ${words}` : linkTo(words, url));
  };
  /** Something within a block. */
  const partOf = (part: Fields): Pieces => {
    switch (part["type"]) {
      case "mrkdwn":
      case "plain_text":
        return said(textOf(part));
      case "button":
      case "workflow_button":
        return buttonOf(part);
      case "image":
        return imageOf(part);
      default:
        return unread(part["type"]);
    }
  };

  const cellOf = (cell: Fields): Pieces => {
    switch (cell["type"]) {
      case "raw_text":
      case "raw_number":
        return said(read.plain(textIn(cell, "text") ?? ""));
      case "rich_text":
        return said(read.markdown(richTextOf(cell)));
      case "action_cell":
        return partOf(fieldsOf(cell["element"]));
      default:
        return unread(cell["type"]);
    }
  };
  const tableOf = (value: unknown): Pieces => {
    const cells = listIn(value).map((row) => allIn(row).map(cellOf));
    const columns = Math.max(0, ...cells.map((row) => row.length));
    const rows = cells.map((row) => {
      const texts = Array.from({ length: columns }, (_, index) =>
        inOneLine(textsOf(row[index] ?? []).join(" ")).replaceAll("|", "\\|"),
      );
      return `| ${texts.join(" | ")} |`;
    });
    const [head, ...others] = rows;
    return [
      ...said(head === undefined ? "" : [head, `|${" --- |".repeat(columns)}`, ...others].join("\n")),
      ...cells.flat(2).filter((piece) => "unread" in piece),
    ];
  };

  const blockOf = (block: Fields): Pieces => {
    switch (block["type"]) {
      case "rich_text":
        return said(read.markdown(richTextOf(block)));
      case "header":
        return said(textOf(block["text"])).flatMap((piece) =>
          "text" in piece ? said(`## ${inOneLine(piece.text)}`) : piece,
        );
      case "section":
        return [
          ...said(textOf(block["text"])),
          ...said(
            listIn(block["fields"])
              .map(textOf)
              .filter((text) => text !== "")
              .map(asRow)
              .join("\n"),
          ),
          ...(block["accessory"] === undefined ? [] : partOf(fieldsOf(block["accessory"]))),
        ];
      case "alert":
        return said(textOf(block["text"]));
      case "context":
      case "actions":
        return together(allIn(block["elements"]).flatMap(partOf), (texts) => texts.join(" · "));
      case "markdown":
        return said(read.markdown(textIn(block, "text") ?? ""));
      case "table":
        return tableOf(block["rows"]);
      case "data_table":
        return [...said(read.plain(textIn(block, "caption") ?? "")), ...tableOf(block["rows"])];
      case "image":
        return imageOf(block);
      case "divider":
        return [];
      default:
        return unread(block["type"]);
    }
  };
  const blocksOf = (value: unknown): Pieces => allIn(value).flatMap(blockOf);

  const attachmentOf = (one: Fields): Pieces => {
    const [title, author] = ["title", "author_name"].map((name) => inOneLine(read.plain(textIn(one, name) ?? "")));
    const fields = allIn(one["fields"]).flatMap((field) => {
      const [name, value] = [read.plain(textIn(field, "title") ?? ""), read.own(textIn(field, "value") ?? "")];
      const words = [name === "" ? "" : `**${name.replace(/:$/, "")}:**`, value]
        .filter((text) => text !== "")
        .join(" ");
      return words === "" ? [] : [asRow(words)];
    });
    const url = textIn(one, "image_url");
    const pieces = [
      ...said(read.own(textIn(one, "pretext") ?? "")),
      ...said(author === undefined || author === "" ? "" : linkTo(author, textIn(one, "author_link"))),
      ...said(title === undefined || title === "" ? "" : `**${linkTo(title, textIn(one, "title_link"))}**`),
      ...said(read.own(textIn(one, "text") ?? "")),
      ...said(fields.join("\n")),
      ...blocksOf(one["blocks"]),
      // Those of a message that somebody has shared.
      ...allIn(one["message_blocks"]).flatMap((shared) => blocksOf(fieldsOf(shared["message"])["blocks"])),
      ...(url === undefined ? [] : imageOf({}, url)),
      ...together(allIn(one["actions"]).flatMap(partOf), (texts) => texts.join(" · ")),
      ...said(read.own(textIn(one, "footer") ?? "")),
    ];
    // For who sees nothing of the rest, such as in a notification.
    return pieces.length > 0 ? pieces : said(read.own(textIn(one, "fallback") ?? ""));
  };
  return { blocksOf, attachmentOf };
};

/** The words alone: one text may have signs, or the name of an emoji, where another has none. */
const wordsOf = (text: string): ReadonlyArray<string> =>
  text
    .replaceAll(/:[\w+-]+:/g, " ")
    .replaceAll(/[*_~`\\]/g, "")
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? [];
/** Whether each line of a text is in another one. */
const isWithin = (part: string, whole: string): boolean => {
  const all = ` ${wordsOf(whole).join(" ")} `;
  return part.split("\n").every((line) => all.includes(` ${wordsOf(line).join(" ")} `) || wordsOf(line).length === 0);
};
/** Whether it says nothing that is not in the other one, in whatever order. */
const hasNothingBeside = (text: string, whole: string): boolean => {
  const all = new Set(wordsOf(whole));
  return wordsOf(text).every((word) => all.has(word));
};

export interface Written {
  readonly text: string;
  readonly blocks?: unknown;
  readonly attachments?: unknown;
  /** What a person writes is all in the text, which stays as it is. */
  readonly isOfPerson: boolean;
}

/** All that a message says, once each. */
export const readMessage = Effect.fnUntraced(function* <EU, EC>(
  { text, blocks, attachments, isOfPerson }: Written,
  reading: Reading<EU, EC>,
) {
  if (isOfPerson && text !== "") {
    const own = (yield* readerOf(text, reading)).own(text);
    if (own !== "") {
      return own;
    }
  }
  const read = yield* readerOf([text, blocks, attachments], reading);
  const own = read.own(text);
  const { blocksOf, attachmentOf } = makeShowing(read);
  const below = allIn(attachments).map(attachmentOf);
  const inBlocks = blocksOf(blocks);
  const shown = textsOf(inBlocks).join("\n\n");
  // Slack shows the text only where there are no blocks. It is said nevertheless if it has more than they have.
  const first = own !== "" && isWithin(shown, own) ? own : hasNothingBeside(own, shown) ? shown : `${own}\n\n${shown}`;
  const all = below
    .map((pieces) => textsOf(pieces).join("\n\n"))
    .reduce(
      (before, one) =>
        before !== "" && isWithin(one, before) ? before : isWithin(before, one) ? one : `${before}\n\n${one}`,
      first,
    );
  const kinds = new Set([...inBlocks, ...below.flat()].flatMap((piece) => ("unread" in piece ? [piece.unread] : [])));
  return [
    all,
    kinds.size === 0 ? "" : `(There is more in this message, which Loft cannot read: ${[...kinds].join(", ")}.)`,
  ]
    .filter((one) => one !== "")
    .join("\n\n");
});
