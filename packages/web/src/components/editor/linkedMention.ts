import { fragmentIn, mentionOf } from "@loft/client/thread/references";
import { readReference } from "@loft/client/thread/showReference";
import type { Mention } from "@loft/domain/Mention";
import * as Effect from "effect/Effect";

import { pluginRowAt } from "#/components/links/ownPage.ts";
import { contributedNow, rowMentionOf } from "#/plugins/plugins.ts";

/**
 * What a text speaks of that is a link of Loft and nothing else, once that is known: nothing if it is gone. A server may
 * have several names, so any is taken.
 */
export function linkedMention(text: string): Effect.Effect<Mention | undefined> | undefined {
  const place = fragmentIn(text);
  if (place !== undefined) {
    return readReference(place).pipe(
      Effect.map(({ reference }) => mentionOf(reference)),
      Effect.orElseSucceed(() => undefined),
    );
  }
  const row = pluginRowAt(text.trim());
  const known = row === undefined ? undefined : rowMentionOf(contributedNow(), row.plugin);
  const { kind, row: ofRow } = known?.thing ?? {};
  if (row === undefined || known === undefined || kind === undefined || ofRow === undefined) {
    return undefined;
  }
  const { plugin } = known;
  return Effect.map(ofRow.calledOf(row.id), (label) =>
    label === undefined ? undefined : { plugin, kind, id: row.id, label },
  );
}
