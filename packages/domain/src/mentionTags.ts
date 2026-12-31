import { renderMention, replaceMentions, withPlainMentions } from "./Mention.ts";
import type { MentionTarget } from "./Mention.ts";
import { PluginId } from "./Plugin.ts";
import { replaceTags } from "./writtenTags.ts";

/**
 * Whom an agent calls in a reply, `<mention id="502"/>`, by the ID that the service has for them. Within Loft it is a
 * link, `[@502](loft:chat/person/502)`, as people whom the person has given it are: so both go one way. The server writes
 * it as the service does, and the app draws who it is.
 */
const TARGET = { plugin: PluginId.make("chat"), kind: "person" } as const;

/** Stands for the ID of the person who uses Loft, as their messages do not say it. */
export const OWNER = "owner";

/** The ID in such a link; nothing for any other. */
export const mentionedId = ({ plugin, kind, id }: MentionTarget): string | undefined =>
  plugin === TARGET.plugin && kind === TARGET.kind ? id : undefined;

/** The words of a reply with links for its tags. While more is written, `isWhole` is false, and no half of one is there. */
export const withMentionLinks = (text: string, isWhole = true): string =>
  replaceTags(
    // Only a tag makes one: a link may stand in words of somebody else.
    replaceMentions(text, (mention, link) => (mentionedId(mention) === undefined ? link : withPlainMentions(link))),
    "mention",
    (attributes) => {
      const id = attributes.get("id")?.trim() ?? "";
      return id === "" ? "" : renderMention({ ...TARGET, id, label: id });
    },
    { isWhole },
  );
