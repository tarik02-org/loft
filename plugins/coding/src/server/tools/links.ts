import { ask } from "@loft/database/Store";
import { Caller } from "@loft/plugin/server/Caller";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { LinkId } from "../../Link.ts";
import { accountName, nameOf } from "../../contract/Forge.ts";
import type { ItemRef } from "../../contract/Forge.ts";
import { Forges } from "../Forges.ts";
import { Links } from "../Links.ts";
import { LinkStore } from "../LinkStore.ts";
import { WatchEvents } from "../news.ts";
import { makeUsable, refused } from "../usable.ts";
import { tool } from "./kit.ts";

const ListedLink = Schema.Struct({
  id: LinkId,
  name: Schema.String,
  account: Schema.String,
  isWatched: Schema.Boolean,
  passive: Schema.optionalKey(Schema.Boolean),
  on: Schema.optionalKey(Schema.Union([Schema.Literal("all"), WatchEvents])),
  note: Schema.optionalKey(Schema.String),
});

export const makeLinkTools = Effect.fnUntraced(function* (kind: ItemRef["kind"]) {
  const links = yield* Links;
  const store = yield* LinkStore;
  const forges = yield* Forges;
  const usable = yield* makeUsable();
  const what = kind === "pull" ? "pull requests" : "issues";
  const list = `${kind}s__list_links`;

  const here = Effect.gen(function* () {
    const { threadId } = yield* Caller;
    const accounts = yield* usable(kind === "pull" ? "code" : "issues", undefined);
    const adapters = yield* forges.adapters;
    const rows = yield* ask(store.list({ threadId }));

    return rows.flatMap(({ id, ref, isWatched, note, on, passive }): ReadonlyArray<typeof ListedLink.Type> => {
      const account = accounts.find((one) => one.id === ref.accountId);
      if (ref.kind !== kind || account === undefined) {
        return [];
      }
      return [
        {
          id,
          name: nameOf(ref, adapters.get(account.kind)?.forge),
          account: accountName(account),
          isWatched,
          ...(isWatched ? { passive, on: on ?? "all" } : {}),
          ...(isWatched && note !== null ? { note } : {}),
        },
      ];
    });
  });

  return [
    tool({
      name: "list_links",
      category: "read",
      description: `Lists ${what} linked to this thread, watched or not. For each watch, shows whether it is passive, the note and which events wake you.`,
      input: Schema.Struct({}),
      output: Schema.Struct({ links: Schema.Array(ListedLink) }),
      run: () => Effect.map(here, (all) => ({ links: all })),
    }),
    tool({
      name: "unlink",
      category: "write",
      description: "Removes one link from this thread and stops its watch. Leaves other threads and the host alone.",
      input: Schema.Struct({ id: LinkId.annotate({ description: `The link id from \`${list}\`` }) }),
      output: Schema.String,
      run: Effect.fnUntraced(function* ({ id }) {
        if (!(yield* here).some((link) => link.id === id)) {
          return yield* refused(`No such link here. Use \`${list}\` to see the links of this thread.`);
        }
        yield* links.remove(id);
        return "Unlinked from this thread";
      }),
    }),
  ];
});
