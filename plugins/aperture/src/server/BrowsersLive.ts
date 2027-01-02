import { Sessions, Settings, Shares } from "@aperture-browser/control-api/client";
import { ask } from "@loft/database/Store";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import { Equipment } from "@loft/plugin/server/Equipment";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";

import { ApertureProblem } from "../Browser.ts";
import type { BrowserId, Use, Attach, Browser } from "../Browser.ts";
import { EVERYWHERE } from "../Way.ts";
import { makeAtWork } from "./atWork.ts";
import { Browsers } from "./Browsers.ts";
import { BrowserStore } from "./BrowserStore.ts";
import { makeChosen } from "./chosen.ts";
import { makeLeftovers, TAG } from "./leftovers.ts";
import { makeReaching } from "./reaching.ts";
import { Servers } from "./Servers.ts";
import { stateOf } from "./sessionStates.ts";
import { Ways } from "./Ways.ts";

/** After this long without any use, an agent that uses it again begins anew, and the person is shown it. */
const PAUSE = Duration.toMillis(Duration.minutes(10));
/** What a new ticket is good for at least, whatever the two servers' clocks say. */
const LEAST = Duration.toMillis(Duration.minutes(1));
/** What a person does in a browser. Files and recordings need requests that Aperture takes from its own pages only. */
const ACCESS = { input: "rw", tabs: "rw", lease: "rw", clipboard: "rw", sound: "r" } as const;

export const makeBrowsers = Effect.fn("makeBrowsers")(function* () {
  const store = yield* BrowserStore;
  const equipment = yield* Equipment;
  const servers = yield* Servers;
  const ways = yield* Ways;
  const chosen = yield* makeChosen();
  const { reach, awake } = yield* makeReaching();
  const { deleteSession, forget } = yield* makeLeftovers();
  const used = yield* PubSub.unbounded<Use>();
  const atWork = yield* makeAtWork();
  /** When agents last used each. */
  const lastUse = new Map<BrowserId, number>();

  const ofProject = Effect.fnUntraced(function* (id: ProjectId) {
    return yield* ask(store.ofProject(id));
  });
  const get = Effect.fn("Browsers.get")(function* (id: BrowserId) {
    return (
      (yield* ask(store.get(id))) ??
      (yield* new ApertureProblem({ reason: { _tag: "Missing" }, detail: "This browser is gone" }))
    );
  });

  const list = ask(store.all);
  const uses = Stream.fromPubSub(used);
  const atWorkInBrowsers = atWork.tabs;

  const seenBy = Effect.fn("Browsers.seenBy")(function* ({ serverId, sessionId }: Browser) {
    const params = { id: sessionId };
    const { place } = yield* servers.open(serverId);
    const { workspaceId } = yield* servers.ask(serverId, () => Sessions.get({ params }));
    const now = yield* Clock.currentTimeMillis;
    const links = yield* servers.ask(serverId, () => Shares.list.all({ params }));
    return {
      // One that a person attached may be in another workspace, of which only the ID is known.
      place: workspaceId === null ? null : (place ?? "another"),
      links: links.filter(({ expiresAt }) => expiresAt === null || DateTime.toEpochMillis(expiresAt) > now).length,
    };
  });

  const use = Effect.fn("Browsers.use")(function* (browser: Browser, tab?: number, threadId?: ThreadId) {
    if (tab !== undefined && threadId !== undefined) {
      yield* atWork.note(threadId, { id: browser.id, tab });
    }
    const now = yield* Clock.currentTimeMillis;
    const before = lastUse.get(browser.id);
    lastUse.set(browser.id, now);
    yield* ask(store.used(browser.id));
    if (before === undefined || now - before > PAUSE) {
      yield* PubSub.publish(used, { browser, tab: tab ?? null });
    }
  });

  const states = Effect.fn("Browsers.states")(function* (id: ProjectId) {
    return yield* Effect.forEach(
      yield* ofProject(id),
      ({ id: browser, serverId, sessionId }) =>
        servers
          .ask(serverId, () => Sessions.get({ params: { id: sessionId } }))
          .pipe(
            Effect.map((session) => [{ id: browser, state: stateOf(session) }]),
            Effect.catchReason("ApertureProblem", "Missing", () =>
              Effect.succeed([{ id: browser, state: "gone" as const }]),
            ),
            Effect.catchTag("ApertureProblem", () => Effect.succeed([])),
          ),
      { concurrency: 4 },
    ).pipe(Effect.map((all) => all.flat()));
  });

  const attachable = Effect.fn("Browsers.attachable")(function* (id: ProjectId) {
    const known = new Set((yield* ofProject(id)).map(({ serverId, sessionId }) => `${serverId} ${sessionId}`));
    const found = yield* Effect.forEach(yield* servers.usableIn(id), ({ id: serverId }) =>
      Effect.map(
        servers.ask(serverId, () => Sessions.list.all({ query: {} })),
        (sessions) =>
          sessions
            .filter((session) => !known.has(`${serverId} ${session.id}`) && session.observedState !== "gone")
            .map((session) => ({
              serverId,
              sessionId: session.id,
              label: session.label ?? "Without a name",
              state: stateOf(session),
            })),
      ),
    );
    return found.flat();
  });

  const create = Effect.fn("Browsers.create")(function* (projectId: ProjectId, threadId?: ThreadId, on?: string) {
    const here = yield* servers.hereIn(projectId, threadId);
    const [first] = here.length > 0 || threadId !== undefined ? here : yield* servers.usableIn(projectId);
    const server = on === undefined ? first : here.find(({ name }) => name === on);
    if (server === undefined && on !== undefined) {
      return yield* new ApertureProblem({
        reason: { _tag: "Missing" },
        detail: `This conversation has no Aperture ${on}. There are: ${here.map(({ name }) => name).join(", ")}.`,
      });
    }
    if (server === undefined) {
      return yield* new ApertureProblem({
        reason: { _tag: "Refused" },
        detail:
          "There is no Aperture that this conversation may use. A person adds one in Connections, under Aperture.",
      });
    }
    const label = `Browser ${(yield* ofProject(projectId)).length + 1}`;
    const id = yield* ask(store.begin({ serverId: server.id, projectId, label }));
    const way = yield* ways.usual(projectId);
    if (way !== undefined) {
      yield* ways.say({ browserId: id, site: EVERYWHERE, way });
    }
    // It goes by that from its first page on.
    const proxy = yield* ways.routing({ id, projectId });
    const session = yield* servers
      .ask(
        server.id,
        ({ placeId }) =>
          Sessions.create({
            payload: {
              label: `Loft: ${label}`,
              tags: { [TAG]: id },
              ...(placeId === null ? {} : { workspaceId: placeId }),
              ...(proxy.rules.length === 0 ? {} : { proxy }),
            },
          }),
        threadId,
      )
      .pipe(
        // It may have been made all the same when no answer came: then the sweep finds it by its tag.
        Effect.tapError(({ reason }) => (reason._tag === "Unavailable" ? Effect.void : forget(id))),
      );
    yield* ask(store.made(id, session.id));
    const idle = yield* chosen.sleepsAfter(projectId);
    if (idle !== undefined) {
      const params = { id: session.id, key: "suspendIdleAfter" } as const;
      yield* (
        servers
          .ask(server.id, () => Settings.setSession({ params, payload: { value: idle } }), threadId)
          // The settings say it if an Aperture does not take it. The browser is as good without.
          .pipe(Effect.ignore({ log: "Warn", message: "A browser sleeps when its Aperture says" }))
      );
    }
    if (threadId === undefined) {
      yield* equipment.bring(projectId, server.id);
    }
    return yield* get(id);
  });

  const attach = Effect.fn("Browsers.attach")(function* ({ projectId, serverId, sessionId, goes }: Attach) {
    if (!(yield* servers.usableIn(projectId)).some(({ id }) => id === serverId)) {
      return yield* new ApertureProblem({
        reason: { _tag: "Refused" },
        detail: "This Aperture is for another zone than the conversation",
      });
    }
    const session = yield* servers.ask(serverId, () => Sessions.get({ params: { id: sessionId } }));
    const label = session.label ?? "Browser";
    const id = yield* ask(store.attach({ serverId, projectId, sessionId: session.id, label, goes }));
    yield* equipment.bring(projectId, serverId);
    return yield* get(id);
  });

  const remove = Effect.fn("Browsers.remove")(function* (id: BrowserId) {
    const { serverId, sessionId, goes } = yield* get(id);
    const others = yield* ask(store.sharing({ id, sessionId }));
    if (goes && others.length === 0) {
      yield* deleteSession(serverId, sessionId);
    }
    yield* forget(id);
  });

  const suspend = Effect.fn("Browsers.suspend")(function* (id: BrowserId) {
    const { serverId, sessionId } = yield* get(id);
    yield* servers.ask(serverId, () => Sessions.suspend({ params: { id: sessionId } }));
  });

  const resume = Effect.fn("Browsers.resume")(function* (id: BrowserId) {
    yield* reach(yield* get(id), { resume: true });
  });

  const admit = Effect.fn("Browsers.admit")(function* (id: BrowserId) {
    const browser = yield* get(id);
    yield* reach(browser);
    const { url, ticket, expiresAt } = yield* servers.ask(browser.serverId, () =>
      Sessions.createTicket({ params: { id: browser.sessionId }, payload: { name: "Loft", access: ACCESS } }),
    );
    const [base = url] = url.split("?");
    const left = DateTime.toEpochMillis(expiresAt) - (yield* Clock.currentTimeMillis);
    return { url: base.replace(/\/+$/, ""), ticket, goodFor: Math.max(left, LEAST) };
  });

  return Browsers.of({
    list,
    ofProject,
    get,
    reach,
    awake,
    uses,
    atWork: atWorkInBrowsers,
    seenBy,
    use,
    states,
    attachable,
    create,
    attach,
    remove,
    suspend,
    resume,
    admit,
  });
});

export const BrowsersLive = Layer.effect(Browsers, makeBrowsers());
