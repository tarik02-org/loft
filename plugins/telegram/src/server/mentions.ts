import { escaped } from "@loft/domain/Mention";
import type { Known } from "@loft/domain/Who";
import * as UrlPath from "@loft/utils/UrlPath";
import type { MessageEntity, RenderedMessage } from "telegram-md-entities";

// Whoever is called stands in the Markdown as a link by their ID, which the library lets through only for those whom a
// write may notify. In an ordinary message it becomes what people write there: `@mira`, or a name with the ID behind it.

const ID = /^\d{1,20}$/;
const LINK = /^tg:\/\/user\?id=(\d+)$/;
const HANDLE = /^@\w+$/;

/** Nothing for a group or a channel in whose name somebody wrote. */
export const mentionOf = ({ id, handle, name = id }: Known): string | undefined => {
  // A name is anybody's choice: it is no handle, and the library takes no link with brackets in its words.
  const words = handle === undefined ? escaped(name.replaceAll(/^@+|[[\]]/g, "")) : `@${handle}`;
  return ID.test(id) ? `[${words === "" ? id : words}](${UrlPath.make`tg://user?id=${id}`})` : undefined;
};

const calledBy = (entity: MessageEntity): string | undefined =>
  entity.type === "text_link" ? LINK.exec(entity.url ?? "")?.[1] : undefined;
const isHandle = (text: string, { offset, length }: MessageEntity) => HANDLE.test(text.slice(offset, offset + length));

/** Where the handles of those who are called stand, by where their names begin. */
export const handlesIn = ({ text, entities }: RenderedMessage): ReadonlySet<number> =>
  new Set(
    entities.flatMap((entity) => (calledBy(entity) !== undefined && isHandle(text, entity) ? [entity.offset + 1] : [])),
  );

/** One by the ID, which the library that renders does not have. */
interface TextMention extends Pick<MessageEntity, "offset" | "length"> {
  readonly type: "text_mention";
  readonly user: { readonly id: number; readonly is_bot: boolean; readonly first_name: string };
}
/** What an ordinary message is sent with. */
export interface OrdinaryMessage {
  readonly text: string;
  readonly entities: ReadonlyArray<MessageEntity | TextMention>;
}

/** With mentions of Telegram in the place of those links. */
export const withMentions = ({ text, entities }: RenderedMessage): OrdinaryMessage => ({
  text,
  entities: entities.flatMap((entity): OrdinaryMessage["entities"] => {
    const id = calledBy(entity);
    if (id === undefined) {
      return [entity];
    }
    const { offset, length } = entity;
    // Telegram finds a handle in a text by itself.
    return isHandle(text, entity)
      ? []
      : [
          {
            type: "text_mention",
            offset,
            length,
            user: { id: Number(id), is_bot: false, first_name: text.slice(offset, offset + length) },
          },
        ];
  }),
});
