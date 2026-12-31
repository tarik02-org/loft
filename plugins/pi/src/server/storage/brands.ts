import type { Id, Seq } from "@earendil-works/pi-durable";

// SAFETY: Pi brands its numbers; the database gives them back as plain ones.
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- names the kind of ID the caller asked for
export const brandId = <I extends Id<string>>(value: number): I => value as I;
export const brandSeq = (value: number): Seq => value as Seq;
