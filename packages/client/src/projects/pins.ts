/** Where something is let go of: before or after a pinned one, or after them all. */
export type PinTarget<Id> = { readonly id: Id; readonly after: boolean } | "end";

/** The pinned ones once one, pinned before or not, was put there. */
export function withPinAt<Id>(pins: ReadonlyArray<Id>, moved: Id, target: PinTarget<Id>): ReadonlyArray<Id> {
  // Put next to itself, it stays.
  if (target !== "end" && target.id === moved) {
    return pins;
  }
  const others = pins.filter((id) => id !== moved);
  const index = target === "end" ? others.length : others.indexOf(target.id) + (target.after ? 1 : 0);
  return others.toSpliced(index, 0, moved);
}

interface Pinnable<Id> {
  readonly id: Id;
  readonly pin: number | null;
}

/** The pinned ones, in their order. */
export const pinsOf = <Id>(all: ReadonlyArray<Pinnable<Id>>): ReadonlyArray<Id> =>
  all
    .filter(({ pin }) => pin !== null)
    .toSorted((one, other) => (one.pin ?? 0) - (other.pin ?? 0))
    .map(({ id }) => id);

/** All of them, once only these are pinned. Keeps the same array when nothing changes. */
export function pinnedAs<Id, Of extends Pinnable<Id>>(
  all: ReadonlyArray<Of>,
  pins: ReadonlyArray<Id>,
): ReadonlyArray<Of> {
  const order = new Map(pins.map((id, index) => [id, index + 1]));
  const unchanged = all.every((one) => one.pin === (order.get(one.id) ?? null));
  if (unchanged) {
    return all;
  }
  return all.map((one) => {
    const pin = order.get(one.id) ?? null;
    return one.pin === pin ? one : Object.assign({}, one, { pin });
  });
}
