import { sourceName } from "@loft/domain/Settings";

import type { Over, Sleeper, Wish } from "./awakePlaces.ts";

/** As many as somebody reads to find one that may sleep. */
const NAMED = 5;

const gigabytes = (memoryMb: number) => `${Number((memoryMb / 1024).toFixed(1))} GB`;

const listed = (names: ReadonlyArray<string>) =>
  names.length <= NAMED + 1 ? names.join(", ") : `${names.slice(0, NAMED).join(", ")} and ${names.length - NAMED} more`;

interface Counted {
  readonly wish: Pick<Wish, "id" | "provider">;
  readonly awake: ReadonlyArray<Sleeper & { readonly name: string }>;
}

/** Why one more can't be awake now, with those that are. `server` is its name. */
export function whyNot(server: string, over: Over, { wish, awake }: Counted): string {
  const counted = awake.filter(({ id, provider, inside }) =>
    id === wish.id
      ? false
      : over._tag === "Share"
        ? over.place.id !== null && inside.includes(over.place.id)
        : provider === wish.provider,
  );
  const where = over._tag === "Share" ? `in ${sourceName(over.place)}` : `with ${server}`;
  const are = () => {
    switch (over._tag) {
      case "Share":
      case "Sandboxes":
        return `${counted.length === 1 ? "One sandbox is" : `${counted.length} sandboxes are`} awake ${where}, and the limit is ${over.most}`;
      case "Cpus":
        return `The sandboxes awake ${where} would have ${over.all} CPUs together, and the limit is ${over.most}`;
      case "Memory":
      case "UsualMemory":
        return `The sandboxes awake ${where} would have ${gigabytes(over.all)} of memory together, and the limit is ${gigabytes(over.most)}`;
    }
  };
  return counted.length === 0 ? are() : `${are()}: ${listed(counted.map(({ name }) => name))}`;
}

/** For who can do nothing but wait. */
export const SLEEPS = "One goes to sleep automatically when nothing runs there for a while";

/** Why one can't be there at all. */
export const whyNever = (server: string, over: ReadonlyArray<Over>): string => {
  const most = over.map((one) => (one._tag === "Cpus" ? `${one.most} CPUs` : `${gigabytes(one.most)} of memory`));
  return `All sandboxes awake with ${server} may have ${most.join(" and ")} together, and this one alone is larger. Make it smaller, or raise that limit`;
};

/** What comes of it if a person goes past the limit. */
export const costsOf = (over: ReadonlyArray<Over>): string =>
  over.some(({ _tag }) => _tag === "UsualMemory")
    ? "If they use all of it, programs on that server can run out of memory"
    : "With one more awake, the others may become slower";
