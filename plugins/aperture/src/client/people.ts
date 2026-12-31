interface Member {
  readonly id: number;
  readonly name: string;
  /** The one they look at. */
  readonly tab: number | undefined;
  readonly agent: boolean;
}
interface Presence {
  readonly you: number;
  readonly members: ReadonlyArray<Member>;
}

/** The tabs that somebody else looks at. Loft has one name there wherever it is open, so its other windows are nobody else. */
export function othersAt({ you, members }: Presence): ReadonlyArray<number> {
  const own = members.find(({ id }) => id === you)?.name;
  const others = members.filter(({ id, name, agent }) => id !== you && !agent && name !== own);
  return [...new Set(others.flatMap(({ tab }) => (tab === undefined ? [] : [tab])))];
}
