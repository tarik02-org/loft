import type { PluginId } from "@loft/domain/Plugin";
import { escaped, mentionHref, mentionsIn, replaceMentions } from "@loft/domain/Mention";
import type { PluginTarget } from "@loft/domain/Mention";
import type { ProjectId } from "@loft/domain/Project";
import { withoutNames } from "@loft/domain/Who";
import type { Who } from "@loft/domain/Who";
import type { ZoneId } from "@loft/domain/Zone";
import { isIn, NO_ZONE } from "@loft/domain/Zones";
import { underOwnName } from "@loft/plugin/host/ownName";
import { Caller } from "@loft/plugin/server/Caller";
import type { PluginMentions } from "@loft/plugin/server/Mentions";
import { PeopleProblem } from "@loft/plugin/server/People";
import type { People, PeoplePlace, PeopleSource } from "@loft/plugin/server/People";
import * as Excerpt from "@loft/utils/Excerpt";
import * as JsonText from "@loft/utils/JsonText";
import * as Cache from "effect/Cache";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Redacted from "effect/Redacted";

import { Catalog } from "../catalog/Catalog.ts";
import { Credentials } from "../credentials/Credentials.ts";
import { Secrets } from "../secrets/Secrets.ts";
import { putWhileOpen } from "../registry/ScopedRegistry.ts";

/** For how long somebody is called as they were, without asking again. It is in memory alone. */
const NAME_LASTS = Duration.minutes(10);
const NOBODY_LASTS = Duration.seconds(30);
const MOST_NAMES = 2000;
/** The same of whose an account is. */
const OWNER_LASTS = Duration.days(1);
const MOST_ACCOUNTS = 200;
/** What of a text is looked for: no name is longer. */
const LONGEST_WORDS = 100;

interface PeopleOptions {
  /** What knows such things of a plugin, if threads of the project have that. */
  readonly mentioned: (
    projectId: ProjectId,
    target: Pick<PluginTarget, "plugin" | "kind">,
  ) => Effect.Effect<PluginMentions | undefined>;
}

/** What services say of people, by the zones of their accounts. */
export const makePluginPeople = Effect.fn("makePluginPeople")(function* ({ mentioned }: PeopleOptions) {
  const catalog = yield* Catalog;
  const credentials = yield* Credentials;
  const secrets = yield* Secrets;
  const sources = new Map<string, PeopleSource>();

  const accounts = Effect.gen(function* () {
    const known = new Map((yield* credentials.list).map((one) => [one.ref, one.zones]));
    const all = yield* Effect.forEach([...sources.values()], (source) =>
      Effect.map(source.list, (list) =>
        list.map((at) => ({ source, at, zones: at.zones ?? known.get(at.credential) ?? NO_ZONE })),
      ),
    );
    return all.flat();
  });
  /** The accounts that all of these zones may use, those that work first. */
  const openTo = Effect.fnUntraced(function* (zoneIds: ReadonlyArray<ZoneId>) {
    if (zoneIds.length === 0 || sources.size === 0) {
      return [];
    }
    return (yield* accounts)
      .filter((account) => zoneIds.every((zone) => isIn(account.zones, zone)))
      .toSorted((one, other) => Number(one.at.problem !== null) - Number(other.at.problem !== null));
  });
  const atOf = Effect.fnUntraced(function* (service: string, key: string) {
    const source = sources.get(service);
    const at = source === undefined ? undefined : (yield* source.list).find((one) => one.key === key);
    return source === undefined || at === undefined ? undefined : { source, at };
  });

  const names = yield* Cache.makeWith(
    Effect.fnUntraced(function* ({ key, ...who }: Who & { readonly key: string }) {
      const account = yield* atOf(who.service, key);
      return account === undefined ? undefined : yield* account.source.lookUp(account.at, who);
    }),
    {
      capacity: MOST_NAMES,
      timeToLive: (exit) => (Exit.isSuccess(exit) && exit.value !== undefined ? NAME_LASTS : NOBODY_LASTS),
    },
  );

  const called = (who: Who & { readonly key: string }) =>
    Cache.get(names, who).pipe(
      Effect.catchTag("PeopleProblem", (problem) =>
        Effect.as(
          Effect.logDebug("A service did not say how somebody is called", { service: who.service, error: problem }),
          undefined,
        ),
      ),
    );
  const owners = yield* Cache.makeWith(
    Effect.fnUntraced(function* ({ service, key }: { readonly service: string; readonly key: string }) {
      const account = yield* atOf(service, key);
      return account === undefined ? undefined : yield* account.source.me(account.at);
    }),
    {
      capacity: MOST_ACCOUNTS,
      timeToLive: (exit) => (Exit.isSuccess(exit) ? OWNER_LASTS : NOBODY_LASTS),
    },
  );

  return {
    register: (id: PluginId, source: PeopleSource) =>
      underOwnName(
        id,
        { what: "a service that knows people", name: source.service, isWhole: true },
        putWhileOpen(sources, source.service, source),
      ),
    service: {
      services: Effect.sync(() => new Map([...sources.values()].map(({ service, name }) => [service, name]))),
      own: Effect.gen(function* () {
        const all = yield* catalog.zones;
        const working = (yield* accounts).filter(({ at }) => at.problem === null);
        const known = yield* Effect.forEach(
          working,
          ({ source: { service }, at: { key }, zones }) =>
            Cache.get(owners, { service, key }).pipe(
              Effect.map((person) =>
                person === undefined
                  ? []
                  : [{ known: person, zoneIds: all.map(({ id }) => id).filter((id) => isIn(zones, id)) }],
              ),
              Effect.catchTag("PeopleProblem", (problem) =>
                Effect.as(
                  Effect.logDebug("A service did not say whose an account is", { service, error: problem }),
                  [],
                ),
              ),
            ),
          { concurrency: 4 },
        );
        return known.flat();
      }).pipe(Effect.withSpan("People.own")),
      places: Effect.fn("People.places")(function* (zoneIds) {
        const places = new Map<string, PeoplePlace>();
        for (const { source, at } of yield* openTo(zoneIds)) {
          const { key, name, problem } = at;
          const where = JsonText.of([source.service, name]);
          if (!places.has(where)) {
            places.set(where, { service: source.service, serviceName: source.name, key, name, problem });
          }
        }
        return [...places.values()];
      }),
      search: Effect.fn("People.search")(function* ({ service, key }, words, zoneIds) {
        const wanted = words.trim();
        if (wanted === "") {
          return [];
        }
        const open = (yield* openTo(zoneIds)).find(({ source, at }) => source.service === service && at.key === key);
        return open === undefined
          ? yield* new PeopleProblem({ detail: "The account no longer exists" })
          : yield* open.source.search(open.at, Excerpt.clip(wanted, LONGEST_WORDS));
      }),
      lookUp: Effect.fn("People.lookUp")(function* ({ service, place, id }, zoneIds) {
        for (const { source, at } of yield* openTo(zoneIds)) {
          if (source.service === service) {
            const known = yield* called({ key: at.key, service, place, id });
            if (known !== undefined) {
              return known;
            }
          }
        }
        return undefined;
      }),
      written: Effect.fn("People.written")(function* (text, { service, key }) {
        const source = sources.get(service);
        const named = mentionsIn(text).flatMap((mention) => (mention.plugin === undefined ? [] : [mention]));
        if (source === undefined || named.length === 0) {
          return text;
        }
        const { projectId } = yield* Caller;
        const instead = new Map<string, string>();
        for (const mention of named) {
          const whoIn = (yield* mentioned(projectId, mention))?.whoIn;
          if (whoIn !== undefined) {
            const all = yield* whoIn(mention.id, service);
            // By the ID, as the handle that was kept may be another's by now, who would hear of it then.
            const now = yield* Effect.forEach(all, ({ place, id }) => called({ key, service, place, id }));
            const known = now.find((one) => one !== undefined);
            instead.set(
              mentionHref(mention),
              known === undefined ? escaped(mention.label) : source.write(known, mention.label),
            );
          }
        }
        return replaceMentions(text, (mention, link) => instead.get(mentionHref(mention)) ?? link);
      }),
      addressMark: Effect.fn("People.addressMark")(function* (who, zoneIds) {
        for (const { source, at } of yield* openTo(zoneIds)) {
          if (source.service === who.service && source.confirmedAddress !== undefined) {
            const address = yield* source.confirmedAddress(at, who);
            if (address !== undefined) {
              const text = Redacted.value(address).trim().toLowerCase();
              return yield* secrets.fingerprint(new TextEncoder().encode(`address of a person ${text}`));
            }
          }
        }
        return undefined;
      }),
      toKeep: (known) =>
        Effect.sync(() => (sources.get(known.service)?.areNamesKept === true ? known : withoutNames(known))),
    } satisfies Omit<People["Service"], "add">,
  };
});
