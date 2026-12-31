import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { ProjectId } from "@loft/domain/Project";
import { projectOf } from "@loft/domain/testing/threads";
import type { ThreadId } from "@loft/domain/Thread";
import type { Known } from "@loft/domain/Who";
import { ZoneId } from "@loft/domain/Zone";
import { People } from "@loft/plugin/server/People";
import type { OwnPerson } from "@loft/plugin/server/People";
import { Projects } from "@loft/plugin/server/Projects";
import { Work } from "@loft/plugin/server/Work";
import { makePluginHost } from "@loft/plugin/testing/pluginHost";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { linkOf } from "../src/Contact.ts";
import type { ContactId, ContactLine } from "../src/Contact.ts";
import type { Appearance } from "../src/server/appearances.ts";
import { Contacts } from "../src/server/Contacts.ts";
import { makeContacts } from "../src/server/ContactsLive.ts";
import { contactStoreTest, Meeting } from "../src/server/ContactStoreTest.ts";
import { context as told } from "../src/server/context.ts";
import { mentions, tools } from "../src/server/tools.ts";

export const PIER = "https://pier.example";
/** Somebody at the pier, a service that lets nobody keep names. */
export const at = (id: string, more: Partial<Known> = {}): Known => ({ service: "pier", place: PIER, id, ...more });

/** Contacts with all that agents have for them. Who came up in threads, and what the pier says of people, is only said here. */
export const makeContactHost = Effect.gen(function* () {
  const host = yield* makePluginHost("contacts");
  const zoneOf = new Map<ThreadId, ZoneId>();
  const projects = new Map<ProjectId, ZoneId>();
  /** How the pier calls people now, and the addresses that it has confirmed, by their IDs. */
  const [names, addresses] = [new Map<string, string>(), new Map<string, string>()];
  let own: ReadonlyArray<OwnPerson> = [];

  const Around = Layer.mergeAll(
    WithoutDatabase,
    contactStoreTest(zoneOf),
    Layer.mock(People, {
      services: Effect.succeed(new Map([["pier", "Pier"]])),
      own: Effect.sync(() => own),
      toKeep: ({ service, place, id, isBot }) =>
        Effect.succeed({ service, place, id, ...(isBot === undefined ? {} : { isBot }) }),
      lookUp: ({ service, place, id }) =>
        Effect.sync(() => {
          const name = names.get(id);
          return name === undefined ? undefined : { service, place, id, name };
        }),
      addressMark: ({ id }) => Effect.sync(() => addresses.get(id)),
    }),
    Layer.mock(Projects, {
      list: Effect.sync(() => [...projects].map(([id, zoneId]) => projectOf(id, { zoneId }))),
    }),
    Layer.mock(Work, {
      reachOf: () =>
        Effect.succeed({
          isForOutside: false,
          hasProject: () => true,
          hasZone: () => true,
          threads: () => Effect.succeed(new Set()),
          standing: null,
          standsBehind: () => Effect.succeed(true),
        }),
    }),
  );
  const services = yield* Layer.build(
    Layer.mergeAll(tools, mentions, told).pipe(
      Layer.provideMerge(Layer.effect(Contacts, makeContacts())),
      Layer.provideMerge(Around),
      Layer.provide(host.layer),
    ),
  );
  const contacts = Context.get(services, Contacts);
  const { meet } = Context.get(services, Meeting);
  const lineOf = Effect.fnUntraced(function* (id: string) {
    const all = yield* contacts.list("person");
    return yield* Effect.fromNullishOr(all.find(({ handles }) => handles.some(({ who }) => who.id === id)));
  });

  return {
    ...host,
    contacts,
    names,
    addresses,
    zone: Effect.sync(() => ZoneId.make(crypto.randomUUID())),
    /** A thread of a project of its own there, or in a zone that is no other's. */
    threadIn: Effect.fnUntraced(function* (zoneId: ZoneId = ZoneId.make(crypto.randomUUID())) {
      const projectId = ProjectId.make(crypto.randomUUID());
      const thread = yield* host.thread({ projectId });
      projects.set(projectId, zoneId);
      zoneOf.set(thread.id, zoneId);
      return thread;
    }),
    /** Has them come up in a thread just now. */
    meet: (threadId: ThreadId, ...all: ReadonlyArray<Appearance>) =>
      Effect.flatMap(Clock.currentTimeMillis, (now) => meet(threadId, all, now)),
    /** Has Loft be signed in as them, with an account of these zones. */
    signIn: (known: Known, ...zoneIds: ReadonlyArray<ZoneId>) =>
      Effect.sync(() => {
        own = [...own, { known, zoneIds }];
      }),
    /** Who has this ID in a service, as the person sees them. */
    lineOf,
    /** The contacts of two that come up in a thread. */
    twoIn: Effect.fnUntraced(function* (threadId: ThreadId, one: Known, other: Known) {
      yield* meet(
        threadId,
        [one, other].map((who) => ({ how: "seen", who })),
        yield* Clock.currentTimeMillis,
      );
      return [(yield* lineOf(one.id)).id, (yield* lineOf(other.id)).id] as const;
    }),
  };
});
export const idsIn = ({ handles }: Pick<ContactLine, "handles">) => handles.map(({ who }) => who.id).toSorted();
export const linkTo = (contactId: ContactId) => `[@Anna](${linkOf(contactId)})`;
