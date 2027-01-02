import { ask } from "@loft/database/Store";
import type { Computer } from "@loft/domain/Computer";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Changes } from "../changes/Changes.ts";
import { ComputerLinks } from "./ComputerLinks.ts";
import { ComputerStore } from "./ComputerStore.ts";
import { makeComputerCalls } from "./computerCalls.ts";
import { routeComputers } from "./routeComputers.ts";
import { makeComputerDoor } from "./computerDoor.ts";
import { makeComputerUpdates } from "./computerUpdates.ts";
import { makeComputerInvitation } from "./computerInvitation.ts";
import { MachineClosed } from "./failures.ts";
import { makeOpenComputers } from "./openComputers.ts";
import { TicketStore } from "./TicketStore.ts";

export const makeComputerLinks = Effect.fn("makeComputerLinks")(function* () {
  const store = yield* ComputerStore;
  const tickets = yield* TicketStore;
  const run = Effect.runPromiseWith(yield* Effect.context());
  const tell = (yield* Changes).tell("computers");
  const invitation = yield* makeComputerInvitation(tell);
  const door = yield* makeComputerDoor({ invitation, tell });
  const updates = yield* makeComputerUpdates(tell);
  const open = yield* makeOpenComputers(tell, updates);

  const local = ComputerLinks.of({
    serve: yield* makeComputerCalls(door, open, tell),
    check: open.check,
    list: Effect.gen(function* () {
      const [all, used] = yield* Effect.all([ask(store.present), ask(tickets.used)]);
      const shown = yield* Effect.forEach(
        all,
        Effect.fnUntraced(function* (record) {
          const { environmentId, key, system, arch, seenAt, paused, trouble, rules, version, hasLeft } = record;
          if (environmentId === null) {
            return [];
          }
          const state = open.has(environmentId) ? "Connected" : hasLeft ? "Left" : "Away";
          const computer: Computer = {
            environmentId,
            key,
            system,
            arch,
            seenAt,
            paused,
            trouble,
            rules,
            version,
            update: hasLeft ? null : yield* updates.of(record),
            tickets: record.tickets.map(({ path, waits }) => ({
              path,
              waits,
              isUsed: used.some((one) => one.environmentId === environmentId && one.path === path),
            })),
            state,
          };
          return [computer];
        }),
      );
      return shown.flat();
    }),
    waiting: door.waiting,
    allowed: door.allowed,
    deny: door.deny,
    arrival: door.arrival,
    invite: invitation.make,
    uninvite: invitation.end,
    invitation: invitation.now,
    say: open.say,
    giveBack: open.giveBack,
    besides: open.besides,
    home: open.home,
    dismiss: open.dismiss,
    present: open.ids,
    tellRunning: open.tellRunning,
    connect: open.connect,
    reach: open.reach,
    whyNoWay: open.whyNoWay,
    measure: open.measure,
    traceless: open.traceless,
    transport: (environment, options) => (token, events, signal) =>
      run(
        Effect.catchTag(open.open(environment, token, events, options), "EnvironmentUnavailable", (error) =>
          Effect.fail(new MachineClosed(error)),
        ),
        { signal },
      ),
  });
  return yield* routeComputers(local, open);
});

export const ComputerLinksLive = Layer.effect(ComputerLinks, makeComputerLinks());
