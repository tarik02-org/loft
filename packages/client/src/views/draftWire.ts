import { DraftId, DraftKind } from "@loft/domain/Draft";
import type { DraftValue, SaveDraftValue } from "@loft/domain/Draft";
import { othersOf } from "@loft/domain/View";
import type { SaveViewValue, ViewValue } from "@loft/domain/View";
import { draftAt, draftName, partsOfName } from "@loft/plugin/host/viewValues";
import * as Schema from "effect/Schema";

// A store knows drafts as it does all other values: here is where one becomes the other.

export const asView = ({ id, kind, isOthers, value }: DraftValue): ViewValue => {
  const { tab, key } = draftAt(draftName(kind, id));
  return { tab, key: isOthers ? othersOf(key) : key, value };
};

const isKind = Schema.is(DraftKind);
const isId = Schema.is(DraftId);
const OTHERS = othersOf("");

/** Nothing for what is no draft, which nobody writes there. */
export function asDrafts(values: ReadonlyArray<SaveViewValue>): ReadonlyArray<SaveDraftValue> {
  return values.flatMap(({ tab: _tab, key, ...value }) => {
    const isOthers = key.startsWith(OTHERS);
    const { kind, id } = partsOfName(isOthers ? key.slice(OTHERS.length) : key);
    return isKind(kind) && isId(id) ? [{ id, kind, isOthers, ...value }] : [];
  });
}
