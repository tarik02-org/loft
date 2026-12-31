import { Addresses } from "../client/Addresses.ts";
import { Calls } from "../client/Calls.ts";
import { CardFacts } from "../client/CardFacts.ts";
import { ModelLimits } from "../client/ModelLimits.ts";
import { ModelTasks } from "../client/ModelTasks.ts";
import { PlaceOptions } from "../client/PlaceOptions.ts";
import { underOwnName } from "./ownName.ts";
import type { Open } from "../Opening.ts";
import { Abouts } from "../web/About.ts";
import { Blocks } from "../web/Blocks.ts";
import { Commands } from "../web/Commands.ts";
import { Connections } from "../web/Connections.ts";
import { Entries } from "../web/Entries.ts";
import { EnvironmentServers } from "../web/EnvironmentServers.ts";
import { FolderChanges } from "../web/FolderChanges.ts";
import { FolderWays } from "../web/FolderWays.ts";
import { Hints } from "../web/Hints.ts";
import { Items } from "../web/Item.tsx";
import { Listed } from "../web/Listed.ts";
import { Looks } from "../web/Looks.ts";
import { Mentions } from "../web/Mentions.ts";
import { Pages } from "../web/Pages.ts";
import { StorageKinds } from "../web/StorageKinds.ts";
import { Suggestions } from "../web/Suggestions.ts";
import { TabKinds } from "../web/Tab.tsx";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import { contributedTo } from "./contributed.ts";
import type { Contributed } from "./contributed.ts";

/** Where plugins add to the app: `take` has each thing until the scope closes. */
export function makeOpenings(take: (added: Contributed) => Effect.Effect<void, never, Scope.Scope>) {
  const open = <Id, Thing>(opening: Context.Key<Id, Open<Thing>>): Open<Thing> => ({
    add: (thing, { id }) => take(contributedTo(opening, id, thing)),
  });
  /** For things whose name has the plugin's ID in it. */
  const named = <Id, Thing>(
    opening: Context.Key<Id, Open<Thing>>,
    what: string,
    nameOf: (thing: Thing) => string,
  ): Open<Thing> => ({
    add: (thing, { id }) => underOwnName(id, { what, name: nameOf(thing) }, take(contributedTo(opening, id, thing))),
  });
  // One `pipe` takes no more than twenty.
  const first = Context.make(Abouts, open(Abouts)).pipe(
    Context.add(ModelLimits, open(ModelLimits)),
    Context.add(
      StorageKinds,
      named(StorageKinds, "a kind of storage", ({ kind }) => kind),
    ),
  );
  return first.pipe(
    Context.add(
      Addresses,
      named(Addresses, "an address of settings", ({ name }) => name),
    ),
    Context.add(Blocks, open(Blocks)),
    Context.add(Calls, open(Calls)),
    Context.add(CardFacts, open(CardFacts)),
    Context.add(
      Commands,
      named(Commands, "a command", ({ command }) => command.id),
    ),
    Context.add(Connections, open(Connections)),
    Context.add(Entries, open(Entries)),
    Context.add(EnvironmentServers, open(EnvironmentServers)),
    Context.add(FolderChanges, open(FolderChanges)),
    Context.add(FolderWays, open(FolderWays)),
    Context.add(Hints, open(Hints)),
    Context.add(
      Items,
      named(Items, "how items look", ({ kind }) => kind),
    ),
    Context.add(Listed, open(Listed)),
    Context.add(Looks, open(Looks)),
    Context.add(Mentions, open(Mentions)),
    Context.add(
      ModelTasks,
      named(ModelTasks, "a task of a model", ({ name }) => name),
    ),
    Context.add(Pages, open(Pages)),
    Context.add(
      PlaceOptions,
      named(PlaceOptions, "an option of settings", ({ name }) => name),
    ),
    Context.add(Suggestions, open(Suggestions)),
    Context.add(
      TabKinds,
      named(TabKinds, "a kind of tab", ({ kind }) => kind.name),
    ),
  );
}
