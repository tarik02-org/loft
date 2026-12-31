import { PluginItemKind } from "@loft/domain/Plugin";
import type { PluginItem } from "@loft/domain/Thread";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** How items of a kind that are news of something stand together, where an agent was woken by them and told nobody. */
export interface ItemNews {
  /** What it is about, such as the address of a pull request; nothing for one that cannot be read any more. */
  readonly about: (item: PluginItem) => string | undefined;
  /** Those of one thing as one, the oldest first. */
  readonly together: (items: Arr.NonEmptyReadonlyArray<PluginItem>) => PluginItem;
  /** One right below the one before it, without what that has said already. */
  readonly since: (before: PluginItem, item: PluginItem) => PluginItem;
}

/** A kind of items that a plugin puts into threads, as both of its halves know it. */
export interface ItemKind<Data> {
  readonly id: PluginItemKind;
  readonly make: (data: Data) => PluginItem;
  /** Nothing for what cannot be read any more: its data was deleted, or a newer version wrote it. */
  readonly read: (item: Pick<PluginItem, "version" | "data">) => Option.Option<Data>;
  readonly news?: ItemNews;
}

/** `null` is what stands in the place of data that was deleted. */
type ItemData = Exclude<Schema.Json, null>;

export interface ItemKindOptions<Data, Encoded extends ItemData> {
  readonly plugin: string;
  readonly name: string;
  /** Goes up with each change of the data that `data` could not read. */
  readonly version: number;
  readonly data: Schema.Codec<Data, Encoded>;
  /** What an item says in plain words, its first line by itself. It is kept with the item. */
  readonly text: (data: Data) => string;
  /** For one that tells of something again and again: what of, and all of it as one, such as "5 new comments". */
  readonly news?: {
    readonly about: (data: Data) => string;
    readonly together: (before: Data, after: Data) => Data;
    /** Where each stands below the one before: without what need not be said again, such as the same note. */
    readonly since?: (before: Data, data: Data) => Data;
  };
  /** Brings data of an older version up to this one, as items are never written again. */
  readonly older?: (data: Schema.Json, version: number) => Schema.Json;
}

export const makeItemKind = <Data, Encoded extends ItemData>({
  plugin,
  name,
  version,
  data: schema,
  text,
  older,
  news,
}: ItemKindOptions<Data, Encoded>): ItemKind<Data> => {
  const id = PluginItemKind.make(`${plugin}/${name}`);
  const decode = Schema.decodeUnknownOption(schema);
  const encode = Schema.encodeSync(schema);
  const make = (data: Data): PluginItem => ({
    _tag: "Plugin",
    kind: id,
    version,
    data: encode(data),
    text: text(data),
  });
  const read: ItemKind<Data>["read"] = (item) => {
    // Without data there is nothing to bring up.
    if (item.version > version || item.data === null) {
      return Option.none();
    }
    return decode(item.version === version || older === undefined ? item.data : older(item.data, item.version));
  };
  return {
    id,
    make,
    read,
    ...(news === undefined
      ? {}
      : {
          news: {
            about: (item) => Option.getOrUndefined(Option.map(read(item), news.about)),
            together: (items) => {
              const all = items.flatMap((item) => Option.toArray(read(item)));
              return Arr.isReadonlyArrayNonEmpty(all)
                ? make(all.reduce((before, after) => news.together(before, after)))
                : Arr.lastNonEmpty(items);
            },
            since: (before, item) => {
              const [was, is] = [read(before), read(item)];
              return news.since === undefined || Option.isNone(was) || Option.isNone(is)
                ? item
                : make(news.since(was.value, is.value));
            },
          },
        }),
  };
};
