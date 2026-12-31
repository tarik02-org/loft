import * as JsonText from "@loft/utils/JsonText";
import type { Nodes } from "mdast";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import { renderMarkdown, splitMessage } from "telegram-md-entities";
import type { RenderedMessage } from "telegram-md-entities";

import { linksOver, withLinks } from "./addresses.ts";
import { handlesIn, withMentions } from "./mentions.ts";
import type { OrdinaryMessage } from "./mentions.ts";

// The library sends every text as a rich message, which older apps of Telegram do not show at all, and others not as they
// show what people write. So a text goes as an ordinary message wherever that can show it.

const DRAFTS = "/sendRichMessageDraft";
/** What is sent for a rich message, and what for an ordinary one. An edit can make either of the other. */
const METHODS = [
  ["/sendRichMessage", "/sendMessage"],
  [DRAFTS, "/sendMessageDraft"],
  ["/editMessageText", "/editMessageText"],
] as const;

/** A line under a text makes a heading of it too, but it may be the first sign of a list that is still being written. */
const hasLayout = (markdown: string, root: Nodes): boolean => {
  const isLayout = (node: Nodes): boolean =>
    node.type === "table" ||
    (node.type === "heading" && node.children.length > 0 && markdown[node.position?.start.offset ?? 0] === "#") ||
    ("children" in node && node.children.some(isLayout));
  return isLayout(root);
};

/** Telegram makes a mention of every such name in an ordinary text, and tells whoever has it. */
const NAMES = /(?<!\w)@(?=\w)/g;
/** Nobody sees it, and no line breaks there. */
const JOINER = "\u2060";

const isShown = (words: string, url: string | undefined) => url === words || url === `http://${words}`;
/** Whom an agent calls is not for its words to say, so what looks like a name of Telegram is none, but for a mention. */
const withoutCalls = ({ text, entities }: RenderedMessage): RenderedMessage => {
  const called = handlesIn({ text, entities });
  // Telegram looks for no names in code, nor where a link is that shows its own address.
  const isKept = (at: number) =>
    entities.some(
      ({ type, offset, length, url }) =>
        at >= offset &&
        at < offset + length &&
        (/^(?:code|pre)$/.test(type) || (type === "text_link" && isShown(text.slice(offset, offset + length), url))),
    );
  const names = Array.from(text.matchAll(NAMES), ({ index }) => index + 1).filter(
    (at) => !isKept(at) && !called.has(at),
  );
  const moved = (at: number) => at + names.filter((name) => name < at).length;
  return {
    text: names.toReversed().reduce((all, at) => `${all.slice(0, at)}${JOINER}${all.slice(at)}`, text),
    entities: entities.map((one) => {
      const offset = moved(one.offset);
      return { ...one, offset, length: moved(one.offset + one.length) - offset };
    }),
  };
};

/** Of a list that is still being written, which would make a heading of the line above it for a moment. */
const FIRST_SIGN = /\n {0,3}[-=]+[ \t]*$/;

/** A text for an ordinary message; nothing if that cannot show it, or is too short for it. */
export const plainOf = (markdown: string, isGrowing = false): OrdinaryMessage | undefined => {
  const { root, markdown: linked, addresses } = withLinks(markdown, false);
  if (hasLayout(markdown, root)) {
    return undefined;
  }
  const { text, entities } = renderMarkdown(isGrowing ? linked.replace(FIRST_SIGN, "") : linked, {
    streaming: isGrowing,
    spoiler: false,
    underline: false,
  });
  const links = linksOver({ text, entities }, addresses);
  const message = withoutCalls({
    text,
    entities: [...entities, ...links].toSorted((one, other) => one.offset - other.offset || other.length - one.length),
  });
  return message.text.trim() !== "" && splitMessage(message).length === 1 ? withMentions(message) : undefined;
};

const Others = Schema.Record(Schema.String, Schema.Json);
const Message = Schema.StructWithRest(Schema.Struct({ markdown: Schema.String }), [Others]);
const decode = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.StructWithRest(Schema.Struct({ rich_message: Message }), [Others])),
);
const decodeMessage = Schema.decodeUnknownOption(Schema.fromJsonString(Message));

const withField = (form: FormData, name: string, value: string): FormData => {
  const all = new FormData();
  form.forEach((one, key) => {
    all.append(key, key === name ? value : one);
  });
  return all;
};
/** One with files cannot be an ordinary message, and is a form with JSON in it. */
const formWithLinks = (form: FormData): FormData => {
  const rich = form.get("rich_message");
  const message = typeof rich === "string" ? Option.getOrUndefined(decodeMessage(rich)) : undefined;
  return message === undefined
    ? form
    : withField(
        form,
        "rich_message",
        JsonText.of({ ...message, markdown: withLinks(message.markdown, true).markdown }),
      );
};

/** Has all that the library sends as a rich message go as an ordinary one where that is enough. */
export const plainly = Layer.effect(
  HttpClient.HttpClient,
  Effect.map(
    HttpClient.HttpClient,
    HttpClient.mapRequest((request) => {
      const { body, url } = request;
      const method = METHODS.find(([rich]) => url.endsWith(rich));
      if (method !== undefined && body._tag === "FormData") {
        return HttpClientRequest.bodyFormData(request, formWithLinks(body.formData));
      }
      const asked =
        method === undefined || body._tag !== "Uint8Array"
          ? undefined
          : Option.getOrUndefined(decode(new TextDecoder().decode(body.body)));
      if (method === undefined || asked === undefined) {
        return request;
      }
      const [rich, plain] = method;
      const { rich_message: message, ...rest } = asked;
      const ordinary = plainOf(message.markdown, rich === DRAFTS);
      return ordinary === undefined
        ? HttpClientRequest.bodyJsonUnsafe(request, {
            ...rest,
            rich_message: { ...message, markdown: withLinks(message.markdown, true).markdown },
          })
        : request.pipe(
            HttpClientRequest.setUrl(`${url.slice(0, -rich.length)}${plain}`),
            HttpClientRequest.bodyJsonUnsafe({
              ...rest,
              ...ordinary,
              // As with a rich message, Telegram does not go to look at what an agent links to.
              ...(rich === DRAFTS ? {} : { link_preview_options: { is_disabled: true } }),
            }),
          );
    }),
  ),
);
