import { documentOf } from "@loft/domain/documentOf";
import { renderMention } from "@loft/domain/Mention";
import type { Mention } from "@loft/domain/Mention";
import type { ZoneId } from "@loft/domain/Zone";
import { isIn } from "@loft/domain/Zones";
import type { Zones } from "@loft/domain/Zones";
import type { ListedStore } from "@loft/plugin/client/view";
import { draftAt } from "@loft/plugin/host/viewValues";

import { MESSAGE, threadDraft } from "#/drafts/threadDrafts.ts";
import { environmentsAtFirst } from "#/equipment/equipment.ts";
import { startOf } from "#/message/drafts.ts";
import type { MessageDraft, StartDraft } from "#/message/drafts.ts";
import type { knownNow } from "#/queries/together.ts";
import { settingsFor } from "#/settings/settingsFor.ts";

interface About {
  readonly mention: Mention;
  /** Those whose threads can use what is spoken of; all of them where nobody says. */
  readonly zones?: Zones | undefined;
}

/**
 * Begins a thread whose message speaks of something already, and answers with the ID of its draft. It is in the zone that
 * new ones go to, unless an agent there could not read that.
 */
export function beginAbout(
  store: ListedStore,
  { mention, zones }: About,
  lists: ReturnType<typeof knownNow>,
  forNew: ZoneId,
): string {
  const id = crypto.randomUUID();
  const parts = threadDraft(store, id, { at: null, isBeside: false });
  const zoneId =
    zones === undefined || isIn(zones, forNew) ? forNew : lists.zones.find((zone) => isIn(zones, zone.id))?.id;
  if (zoneId !== undefined && zoneId !== forNew) {
    const environmentIds = environmentsAtFirst(lists, zoneId, settingsFor(lists, { parentId: null, zoneId }));
    parts.set(draftAt(startOf(MESSAGE)), {
      choice: null,
      equipment: { parentId: null, environmentIds, zoneId },
    } satisfies StartDraft);
  }
  // Whoever goes on writes behind it.
  const document = documentOf(`${renderMention(mention)} `);
  parts.set(draftAt(MESSAGE), { document, files: [] } satisfies MessageDraft);
  return id;
}
