import { partsOf, roomOf } from "@loft/domain/Model";
import type { Model, ModelId } from "@loft/domain/Model";

/** The least that it takes in, in tokens: it also reads long conversations. */
const LEAST_ROOM = 30_000;

const priceOf = ({ facts: { price } }: Model) => (price === null ? Infinity : price.input);

/**
 * For small things where nobody has said which: one whose price is known and that nothing newer takes the place of. For a
 * thread only of the provider of what it `uses`, so that no other one sees what is said there.
 */
export const cheapestOf = (offered: ReadonlyArray<Model>, uses: ModelId | undefined): Model | undefined =>
  offered
    .filter(
      (one) =>
        !one.superseded &&
        priceOf(one) < Infinity &&
        (roomOf(one.facts) ?? 0) >= LEAST_ROOM &&
        (uses === undefined || partsOf(one.id).provider === partsOf(uses).provider),
    )
    .toSorted((one, other) => priceOf(one) - priceOf(other))[0];
