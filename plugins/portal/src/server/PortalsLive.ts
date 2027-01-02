import { once } from "@loft/database/once";
import { ask, asked } from "@loft/database/Store";
import { throughOutages } from "@loft/database/statements";
import type { ProjectId } from "@loft/domain/Project";
import { Environments } from "@loft/plugin/server/Environments";
import type { ListenedPort } from "@loft/plugin/server/Environments";
import { Hosts } from "@loft/plugin/server/Hosts";
import { Projects } from "@loft/plugin/server/Projects";
import { Keychain } from "@loft/plugin/server/Keychain";
import * as Slug from "@loft/utils/Slug";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";

import { isOver, PortalId, PortalProblem, untilOf } from "../Portal.ts";
import type { OpenPortal, Portal } from "../Portal.ts";
import { Crafts } from "./Crafts.ts";
import { DOOR, Portals } from "./Portals.ts";
import { PortalStore } from "./PortalStore.ts";
import type { StoredPortal } from "./PortalStore.ts";
import { makeSecrets } from "./secrets.ts";

/** How long a word is good that lets the person in: as long as a browser takes from one page to the next. */
const WORD_LASTS = Duration.toMillis(Duration.minutes(1));
/** How long an environment may take to say what listens there. */
const PATIENCE = Duration.seconds(8);
/** Another server may have closed it, or its project is gone. */
const LOOKS_AGAIN = "10 seconds";

const LONGEST_NAME = 40;
const LETTERS = 5;

const NO_DOMAIN = new PortalProblem({
  detail: "There is no domain for portals yet. A person sets it in Settings → Portal",
});

export const makePortals = Effect.fn("makePortals")(function* () {
  const store = yield* PortalStore;
  const environments = yield* Environments;
  const projects = yield* Projects;
  const crafts = yield* Crafts;
  const keychain = yield* Keychain;
  const { originOf } = yield* Hosts;
  const secrets = yield* makeSecrets();
  const closed = yield* PubSub.unbounded<PortalId>();

  const domainNow = ask(store.domain);
  const domainNeeded = Effect.filterOrFail(
    domainNow,
    (domain) => domain !== null,
    () => NO_DOMAIN,
  );
  /** Whether what it leads to can still come back. Of crafts nobody knows that while their plugin is off. */
  const hasTarget = Effect.fnUntraced(function* ({ target }: Pick<StoredPortal, "target">) {
    if (target._tag === "Port") {
      return true;
    }
    const pages = yield* crafts.now;
    return pages === undefined || (yield* pages.get(target.craftId)) !== undefined;
  });
  const openNow = Effect.fnUntraced(function* (portal: StoredPortal | undefined) {
    if (portal === undefined || isOver(portal, yield* Clock.currentTimeMillis)) {
      return undefined;
    }
    // One that was deleted can be restored for a while, and its portals with it.
    if (!(yield* projects.list).some(({ id }) => id === portal.projectId)) {
      return undefined;
    }
    if (yield* hasTarget(portal)) {
      return portal;
    }
    // The database closes those of an environment or a project, and knows nothing of crafts.
    yield* ask(store.remove(portal.id));
    return undefined;
  });

  const secretOf = ({ id, sealed }: StoredPortal) =>
    Effect.map(keychain.open(id, sealed), (secret) => Option.getOrUndefined(Option.map(secret, Redacted.value)));
  const shownAt = (domain: string) =>
    Effect.fnUntraced(function* (portal: StoredPortal): Effect.fn.Return<Portal> {
      const { sealed: _sealed, hash: _hash, ...shown } = portal;
      const origin = originOf(`${portal.label}.${domain}`);
      const secret = portal.audience === "link" ? yield* secretOf(portal) : undefined;
      return { ...shown, url: secret === undefined ? `${origin}/` : `${origin}${DOOR}${secret}` };
    });

  const make = Effect.fnUntraced(function* (wanted: OpenPortal, id: PortalId, domain: string) {
    const { projectId, target, name, audience, lasts } = wanted;
    if (target._tag === "Craft") {
      const craft = yield* Effect.flatMap(crafts.now, (pages) => pages?.get(target.craftId) ?? Effect.undefined);
      if (craft?.projectId !== projectId) {
        return yield* new PortalProblem({ detail: "The project does not have this craft" });
      }
    } else if (!(yield* environments.ofProject(projectId)).all.some((one) => one.id === target.environmentId)) {
      return yield* new PortalProblem({ detail: "The project does not have this environment" });
    }
    const now = yield* Clock.currentTimeMillis;
    const secret = yield* secrets.fresh;
    const portal: StoredPortal = {
      id,
      projectId,
      target,
      name,
      audience,
      label: [Slug.of(name, LONGEST_NAME) || "portal", yield* secrets.letters(LETTERS)].join("-"),
      sealed: yield* keychain.seal(id, Redacted.make(secret)),
      hash: yield* secrets.hashOf(secret),
      until: untilOf(lasts, now),
    };
    yield* ask(store.add(portal, now));
    return yield* shownAt(domain)(portal);
  });

  yield* environments.inUseOnSettle(
    Effect.gen(function* () {
      if ((yield* domainNow) === null) {
        return [];
      }
      const ports = (yield* ask(store.all)).filter(({ target }) => target._tag === "Port");
      const open = yield* Effect.forEach(ports, openNow);
      return open.flatMap((portal) => (portal?.target._tag === "Port" ? [portal.target.environmentId] : []));
    }),
  );

  const list = Effect.gen(function* () {
    const domain = yield* domainNow;
    if (domain === null) {
      return [];
    }
    const open = yield* Effect.forEach(yield* ask(store.all), openNow);
    return yield* Effect.forEach(
      open.filter((portal) => portal !== undefined),
      shownAt(domain),
    );
  });

  const open = Effect.fn("Portals.open")(function* (wanted: OpenPortal, newId?: string) {
    const domain = yield* domainNeeded;
    const shown = shownAt(domain);
    return yield* once(
      newId,
      (id) =>
        Effect.flatMap(ask(store.get(id)), (portal) =>
          portal === undefined ? Effect.undefined : Effect.map(shown(portal), (one): Portal | undefined => one),
        ),
      make(wanted, PortalId.make(newId ?? (yield* secrets.id)), domain),
    );
  });

  const close = Effect.fn("Portals.close")(function* (id: PortalId) {
    yield* ask(store.remove(id));
    yield* PubSub.publish(closed, id);
  });

  const listening = Effect.fn("Portals.listening")(function* (projectId: ProjectId) {
    const { main, all } = yield* environments.ofProject(projectId);
    return yield* Effect.forEach(
      all,
      Effect.fnUntraced(function* (environment) {
        const listened = yield* environments.listening(environment, projectId).pipe(
          Effect.timeoutOption(PATIENCE),
          Effect.map(Option.getOrElse((): ReadonlyArray<ListenedPort> => [])),
          Effect.catchTag("EnvironmentUnavailable", () => Effect.succeed<ReadonlyArray<ListenedPort>>([])),
        );
        return {
          environmentId: environment.id,
          name: environment.name,
          isMain: main?.id === environment.id,
          // What the person's own commands run is what they mean, and a machine may have many others.
          ports: listened
            .toSorted((one, other) => Number(other.isOwn) - Number(one.isOwn) || one.port - other.port)
            .map(({ port, program }) => ({ port, program: program ?? null })),
        };
      }),
      { concurrency: 4 },
    );
  });

  const enter = Effect.fn("Portals.enter")(function* (label: string, path: string) {
    const domain = yield* domainNeeded;
    const portal = yield* Effect.flatMap(ask(store.labelled(label)), openNow);
    if (portal === undefined) {
      return yield* new PortalProblem({ detail: "This portal is closed" });
    }
    const now = yield* Clock.currentTimeMillis;
    const word = yield* secrets.fresh;
    yield* ask(store.give({ hash: yield* secrets.hashOf(word), portalId: portal.id, until: now + WORD_LASTS }, now));
    const door = UrlPath.raw(`${originOf(`${label}.${domain}`)}${DOOR}`);
    return UrlPath.make`${door}${word}?to=${path}`;
  });

  const at = Effect.fn("Portals.at")((label: string) => Effect.flatMap(ask(store.labelled(label)), openNow));

  const admit = Effect.fn("Portals.admit")(function* (portal: StoredPortal, given: string) {
    const hash = yield* secrets.hashOf(given);
    if (portal.audience === "link") {
      return hash === portal.hash ? given : undefined;
    }
    const isGood = yield* ask(store.take({ hash, portalId: portal.id }, yield* Clock.currentTimeMillis));
    return isGood ? yield* secretOf(portal) : undefined;
  });

  const knows = Effect.fn("Portals.knows")((portal: StoredPortal, shown: string) =>
    Effect.map(secrets.hashOf(shown), (hash) => hash === portal.hash),
  );

  const over = Effect.fnUntraced(function* (portal: StoredPortal) {
    const isClosed = Stream.fromPubSub(closed).pipe(
      Stream.filter((id) => id === portal.id),
      Stream.take(1),
      Stream.runDrain,
    );
    const isGone = throughOutages(asked(store.get(portal.id))).pipe(
      Effect.flatMap(openNow),
      Effect.delay(LOOKS_AGAIN),
      Effect.repeat({ while: (still) => still !== undefined }),
    );
    yield* Effect.raceFirst(isClosed, isGone);
  });

  return Portals.of({ list, open, close, listening, enter, at, admit, knows, over });
});

export const PortalsLive = Layer.effect(Portals, makePortals());
