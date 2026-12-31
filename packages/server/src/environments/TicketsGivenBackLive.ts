import { passingOver, throughOutages } from "@loft/database/statements";
import { ask } from "@loft/database/Store";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { Changes } from "../changes/Changes.ts";
import { ComputerLinks } from "./ComputerLinks.ts";
import { TicketStore } from "./TicketStore.ts";

/** Has computers take back what was dropped into threads, once a person has settled or deleted all of those. */
export const TicketsGivenBackLive = Layer.effectDiscard(
  Effect.gen(function* () {
    const { topics } = yield* Changes;
    const links = yield* ComputerLinks;
    const store = yield* TicketStore;
    const giveBack = Effect.gen(function* () {
      const over = yield* ask(store.over);
      if (over.length === 0) {
        return;
      }
      const computers = yield* links.list;
      yield* Effect.forEach(
        over,
        (ticket) => {
          const computer = computers.find(({ environmentId }) => environmentId === ticket.environmentId);
          // One that is away hears of it when it is there again.
          return computer?.tickets.some(({ path }) => path === ticket.path) === true
            ? links.giveBack(ticket.environmentId, ticket.path)
            : ask(store.forget(ticket));
        },
        { discard: true },
      );
    });
    yield* topics.pipe(
      Stream.filter((all) =>
        all.some(
          (news) =>
            news === "computers" || news === "threads" || (typeof news === "object" && news.topic === "threads"),
        ),
      ),
      Stream.runForEach(() => throughOutages(giveBack).pipe(passingOver("Tickets were not given back"))),
      Effect.forkScoped,
    );
  }),
);
