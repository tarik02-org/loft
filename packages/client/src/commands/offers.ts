import { useOffers } from "@loft/plugin/client/Command";
import type { Command, CommandOffers, Offer, OfferOptions, RunCommand } from "@loft/plugin/client/Command";
import { useEffect, useEffectEvent } from "react";

import type { CommandId } from "#/commands/catalog.ts";

interface Offered {
  readonly id: string;
  readonly offer: () => Offer | undefined;
}
const offered = new Set<Offered>();
const heeding = new Set<() => void>();

export const OFFERS: CommandOffers = {
  offer: (id, offer) => {
    const one = { id, offer };
    offered.add(one);
    return () => {
      offered.delete(one);
    };
  },
  changed: () => {
    for (const heed of heeding) {
      heed();
    }
  },
};

/** Hears each time that something else may be offered, until what it answers is called. */
export const heedOffers = (heed: () => void) => {
  heeding.add(heed);
  return () => {
    heeding.delete(heed);
  };
};

/** What a command does now; nothing if nobody can do it. */
export function offerOf(id: string, isDialogOpen: boolean): Offer | undefined {
  for (const one of [...offered].toReversed()) {
    const offer = one.id === id ? one.offer() : undefined;
    if (offer !== undefined && (offer.isInDialog || !isDialogOpen) && offer.when()) {
      return offer;
    }
  }
  return undefined;
}

/** One that can be done now, as it was asked for before a dialog took the focus: some of them go by that. */
export interface Listed {
  readonly command: Command;
  readonly offer: Offer;
}
const more = new Set<() => ReadonlyArray<Listed>>();
/** Those that are only listed: they come and go with what there is, and have no keys. */
const moreCommands = (): ReadonlyArray<Listed> => [...more].flatMap((list) => list());

/** All that can be done now and is of use in a list. */
export const listedNow = (commands: ReadonlyArray<Command>): ReadonlyArray<Listed> => [
  ...commands.flatMap((command) => {
    const offer = command.isListed === false ? undefined : offerOf(command.id, false);
    return offer === undefined ? [] : [{ command, offer }];
  }),
  ...moreCommands(),
];

/** Adds to what is listed for as long as the component is there. Asked when the list is opened. */
export function useMoreCommands(list: () => ReadonlyArray<Listed>): void {
  const listNow = useEffectEvent(list);
  useEffect(() => {
    const ask = () => listNow();
    more.add(ask);
    return () => {
      more.delete(ask);
    };
  }, []);
}

/** As `useOffers`, for the app's own. */
export const useCommands = (
  runs: Readonly<Partial<Record<CommandId, RunCommand | undefined>>>,
  options?: OfferOptions,
): void => {
  useOffers(runs, options);
};
