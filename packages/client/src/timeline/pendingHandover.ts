import type { HandoverPreview } from "@loft/domain/Handover";
import type { Model } from "@loft/domain/Model";
import type { Profile } from "@loft/domain/Profile";
import type * as Thread from "@loft/domain/Thread";

import type { RowOf } from "#/timeline/row.ts";
import * as RowId from "#/timeline/rowId.ts";

/**
 * The row for a conversation that goes to an engine that does not know it: from when that is chosen until the note of it is
 * there. `preview` is what the server says would happen; nothing where hardly anything is handed over.
 */
export function pendingHandover(
  preview: HandoverPreview | null | undefined,
  { handover }: Pick<Thread.Live, "handover">,
  turns: ReadonlyArray<Pick<Thread.Turn, "items">>,
): RowOf<"handover"> | undefined {
  const at = { kind: "handover", id: RowId.HANDING_OVER } as const;
  const known = preview ?? undefined;
  if (handover !== undefined) {
    const { engine, from, how, way, details, since } = handover;
    return { ...at, engine, from, because: known?.because ?? "engine", how, way, details, since, preview: known };
  }
  const taken = known?.options.find(({ id }) => id === known.way);
  if (known === undefined || taken === undefined || isDone(turns, known.upTo)) {
    return undefined;
  }
  const { engine, from, because, way } = known;
  const { name: how, details } = taken;
  return { ...at, engine, from: from?.name, because, how, way, details, since: undefined, preview: known };
}

/** Whether there is a note of one since. The preview is read again only a moment after that. */
const isDone = (turns: ReadonlyArray<Pick<Thread.Turn, "items">>, upTo: number) =>
  turns.some(({ items }) => items.some(({ position, content }) => position > upTo && content._tag === "Handover"));

/** What a thread is set to if its switch is taken back; nothing if what it had is not there any more. */
export function wayBack(
  { from, because }: Pick<HandoverPreview, "from" | "because">,
  { models, profiles }: { readonly models: ReadonlyArray<Model>; readonly profiles: ReadonlyArray<Profile> },
): Pick<Thread.UpdateThread, "model" | "engine" | "effort" | "speed" | "handover"> | undefined {
  if (because !== "engine" || from === null) {
    return undefined;
  }
  const { engine, model, effort } = from;
  const named = profiles.filter(({ name }) => name === from.profile);
  const [profile, other] =
    named.length < 2 ? named : named.filter((one) => one.engine === engine && one.model === model);
  if (profile !== undefined && other === undefined) {
    return { model: { profile: profile.id }, effort: null, handover: null };
  }
  return models.some((one) => one.id === model && one.engine === engine) && model !== null
    ? { model, engine, effort, ...(from.speed === undefined ? {} : { speed: from.speed }), handover: null }
    : undefined;
}
