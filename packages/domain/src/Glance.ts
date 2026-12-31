import * as Schema from "effect/Schema";

/** What the card beside a thread is called, wherever a person reads it. */
export const GLANCE = "Glance";

/** Those of plugins are called `<plugin>/<name>`, which no word of the app is. */
const BlockIds = Schema.Array(Schema.NonEmptyString.check(Schema.isMaxLength(200))).check(Schema.isMaxLength(200));

/**
 * How a person has arranged the blocks. It is only about looks, and agents are not told. Blocks that are not there now,
 * as their plugin is off, stay in it.
 */
export const Arrangement = Schema.Struct({
  /** Empty as long as it is the usual one. Blocks that it does not name stand beside their usual neighbors. */
  order: BlockIds,
  hidden: BlockIds,
});
export type Arrangement = typeof Arrangement.Type;

export const USUAL_ARRANGEMENT: Arrangement = { order: [], hidden: [] };

/** A block, as far as its place is concerned: a lower `order` is further up. */
interface Placed {
  readonly id: string;
  readonly order: number;
}

const usually = <Block extends Placed>(blocks: ReadonlyArray<Block>): ReadonlyArray<Block> =>
  blocks.toSorted((one, other) => one.order - other.order || (one.id < other.id ? -1 : 1));

/** All that are there or were arranged once, from the top. */
function allIds(blocks: ReadonlyArray<Placed>, order: ReadonlyArray<string>): ReadonlyArray<string> {
  const ids = [...new Set(order)];
  for (const [index, { id }] of usually(blocks).entries()) {
    if (!ids.includes(id)) {
      const above = usually(blocks)[index - 1];
      ids.splice(above === undefined ? 0 : ids.indexOf(above.id) + 1, 0, id);
    }
  }
  return ids;
}

/** The blocks from the top, those that are hidden too. */
export function arranged<Block extends Placed>(
  blocks: ReadonlyArray<Block>,
  { order, hidden }: Arrangement,
): ReadonlyArray<{ readonly block: Block; readonly isHidden: boolean }> {
  const byId = new Map(blocks.map((block) => [block.id, block]));
  return allIds(blocks, order).flatMap((id) => {
    const block = byId.get(id);
    return block === undefined ? [] : [{ block, isHidden: hidden.includes(id) }];
  });
}

export interface Target {
  readonly id: string;
  /** Below it, and not above. */
  readonly after: boolean;
}

/** Puts a block beside another one. */
export function moved(
  blocks: ReadonlyArray<Placed>,
  { order, hidden }: Arrangement,
  id: string,
  { id: target, after }: Target,
): Arrangement {
  const ids = allIds(blocks, order).filter((one) => one !== id);
  const at = ids.indexOf(target);
  if (id === target || at === -1) {
    return { order, hidden };
  }
  const next = ids.toSpliced(at + (after ? 1 : 0), 0, id);
  const isUsual =
    next.join("\n") ===
    usually(blocks)
      .map((block) => block.id)
      .join("\n");
  return { order: isUsual ? [] : next, hidden };
}

/** Puts a block past its neighbor among those that somebody sees; as it was where there is none. */
export function stepped(
  blocks: ReadonlyArray<Placed>,
  arrangement: Arrangement,
  id: string,
  { by, among }: { readonly by: 1 | -1; readonly among: ReadonlyArray<string> },
): Arrangement {
  const neighbor = among[among.indexOf(id) + by];
  return neighbor === undefined || !among.includes(id)
    ? arrangement
    : moved(blocks, arrangement, id, { id: neighbor, after: by === 1 });
}

export const withShown = ({ order, hidden }: Arrangement, id: string, isShown: boolean): Arrangement => ({
  order,
  hidden: isShown ? hidden.filter((one) => one !== id) : [...new Set([...hidden, id])],
});

export const isUsual = ({ order, hidden }: Arrangement): boolean => order.length === 0 && hidden.length === 0;
