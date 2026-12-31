import { waitFor, waitUntil } from "@loft/domain/testing/waiting";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";

import { makeBrowsersHere } from "./browsersHere.ts";

const EMPTY = [{ tab: 1, title: "New Tab", url: "chrome://newtab/" }];

it.live("has an agent's first page in the tab that a new browser begins with", () =>
  Effect.gen(function* () {
    const { aperture, working, ask, asked } = yield* makeBrowsersHere;
    const { thread } = yield* working();
    aperture.now.tabs = EMPTY;
    expect(yield* ask(thread, "open_browser", { url: "https://news.example/" })).toMatchObject({ isError: false });
    expect(asked("execute").at(-1)).toMatchObject({ tab: 1 });
  }).pipe(Effect.scoped),
);

it.live("opens a tab once for each request, in the browser that was used last, and has it stay", () =>
  Effect.gen(function* () {
    const { browsers, tabs, working, known, openings } = yield* makeBrowsersHere;
    const { projectId } = yield* working();
    const browser = yield* browsers.create(projectId);
    const wanted = { key: "one", projectId, browserId: null, url: "https://news.example/" };
    const first = yield* tabs.open(wanted);
    const again = yield* tabs.open(wanted);
    const other = yield* tabs.open({ ...wanted, key: "two" });
    const seen = { first, again, other, id: browser.id, known: (yield* known(browser.id)).get(first.tab) };
    expect(seen.first.id).toBe(seen.id);
    expect(seen.again).toEqual(seen.first);
    expect(seen.other.tab).not.toBe(seen.first.tab);
    expect(seen.known).toMatchObject({ url: "https://news.example/", isOpen: true });
    expect(openings()).toHaveLength(2);
    expect(openings()[0]).toContain('"keepOpen":true');
  }).pipe(Effect.scoped),
);

it.live("says that a tab is for a phone only where the person has one in their hand", () =>
  Effect.gen(function* () {
    const { browsers, tabs, working, openings } = yield* makeBrowsersHere;
    const { projectId } = yield* working();
    yield* browsers.create(projectId);
    const wanted = { projectId, browserId: null, url: "https://news.example/" };
    yield* tabs.open({ ...wanted, key: "in a pocket", isOnPhone: true });
    yield* tabs.open({ ...wanted, key: "at a desk", isOnPhone: false });
    expect(openings().map((one) => one.includes('"phone":true'))).toEqual([true, false]);
  }).pipe(Effect.scoped),
);

it.live("gives tabs of agents the size that a place says before their page, and leaves those of people alone", () =>
  Effect.gen(function* () {
    const { aperture, tabs, working, ask, asked } = yield* makeBrowsersHere;
    aperture.now.tabs = EMPTY;
    const size = { width: 1440, height: 900, scale: 2 };
    const { thread, projectId } = yield* working({ "aperture/page-size": "1440x900", "aperture/scale": 2 });
    yield* ask(thread, "open_browser", { url: "https://news.example/" });
    yield* ask(thread, "execute", { code: "return 1" });
    yield* ask(thread, "execute", { code: "return 2", tab: 1 });
    yield* tabs.open({ key: "of a person", projectId, browserId: null, url: "https://shop.example/" });
    const [, opened, , ofPerson] = asked("tabs");
    const second = asked("execute")[1]?.["tab"];
    expect(asked("tabs")).toHaveLength(4);
    expect(asked("tabs")[0]).toEqual({ action: "viewport", tab: 1, ...size });
    expect(opened).toMatchObject({ action: "new", url: "chrome://newtab/", ...size });
    expect(asked("tabs")[2]).toEqual({ action: "viewport", tab: second, ...size });
    expect(ofPerson).toEqual({ action: "new", url: "https://shop.example/", keepOpen: true });
    expect(asked("execute").map(({ tab }) => tab)).toEqual([1, expect.any(Number), 1]);
    // The tab had its size before the agent did anything in it.
    const order = aperture.workshop.calls.map((one) => /viewport|execute/.exec(one)?.[0]);
    expect(order.slice(0, 5)).toEqual(["viewport", "execute", undefined, "viewport", "execute"]);
  }).pipe(Effect.scoped),
);

it.live("gives a tab its size only once where it takes that as it opens", () =>
  Effect.gen(function* () {
    const { aperture, browsers, working, ask, asked } = yield* makeBrowsersHere;
    aperture.now.sizesAtOnce = true;
    const { thread, projectId } = yield* working({ "aperture/page-size": "1600x1000" });
    yield* browsers.create(projectId);
    yield* ask(thread, "execute", { code: "return 1" });
    expect(asked("tabs")).toEqual([{ action: "new", url: "chrome://newtab/", width: 1600, height: 1000 }]);
  }).pipe(Effect.scoped),
);

it.live("keeps the size that Aperture gives a tab where only the scale is said", () =>
  Effect.gen(function* () {
    const { browsers, working, ask, asked } = yield* makeBrowsersHere;
    const { thread, projectId } = yield* working({ "aperture/page-size": "usual", "aperture/scale": 1.5 });
    yield* browsers.create(projectId);
    yield* ask(thread, "execute", { code: "return 1" });
    expect(asked("tabs")[1]).toMatchObject({ action: "viewport", width: 1280, height: 720, scale: 1.5 });
  }).pipe(Effect.scoped),
);

it.live("shows agents a page in its own pixels, however many it is drawn with", () =>
  Effect.gen(function* () {
    const { aperture, browsers, working, ask } = yield* makeBrowsersHere;
    const [tab] = EMPTY;
    aperture.now.tabs = [{ tab: 1, title: "", url: "", ...tab, width: 1280, height: 720 }];
    const { thread, projectId } = yield* working();
    yield* browsers.create(projectId);
    const shot = yield* ask(thread, "screenshot");
    expect(shot).toMatchObject({ isError: false });
    expect(aperture.pictures).toEqual(["?width=1280"]);
  }).pipe(Effect.scoped),
);

it.live("goes on opening a tab whose page was loaded again meanwhile", () =>
  Effect.gen(function* () {
    const { aperture, browsers, tabs, working, openings } = yield* makeBrowsersHere;
    const opening = yield* Latch.make();
    aperture.now.opening = opening.await;
    const { projectId } = yield* working();
    yield* browsers.create(projectId);
    const wanted = { key: "reloaded", projectId, browserId: null, url: "https://news.example/" };
    const first = yield* Effect.forkChild(tabs.open(wanted));
    yield* Effect.sync(() => openings().length).pipe(waitUntil("the tab to be opened", (count) => count === 1));
    yield* Fiber.interrupt(first);
    const second = yield* Effect.forkChild(tabs.open(wanted), { startImmediately: true });
    yield* opening.open;
    const { tab } = yield* Fiber.join(second).pipe(waitFor("the tab of the second one who asked"));
    expect(tab).toBeGreaterThan(100);
    expect(openings()).toHaveLength(1);
  }).pipe(Effect.scoped),
);

it.live("uses the empty tab that a new browser begins with, and leaves none beside a page", () =>
  Effect.gen(function* () {
    const { aperture, browsers, tabs, working } = yield* makeBrowsersHere;
    aperture.now.tabs = EMPTY;
    const one = yield* working();
    const empty = yield* tabs.open({ key: "empty", projectId: one.projectId, browserId: null, url: null });
    const other = yield* working();
    const url = "https://news.example/";
    const page = yield* tabs.open({ key: "page", projectId: other.projectId, browserId: null, url });
    const { sessionId } = yield* browsers.get(page.id);
    const seen = { empty: empty.tab, left: aperture.sessions.get(sessionId)?.tabs.map((tab) => tab.url) };
    expect(seen).toEqual({ empty: 1, left: ["https://news.example/"] });
  }).pipe(Effect.scoped),
);

it.live("opens a new browser for a tab if Aperture has lost the last one", () =>
  Effect.gen(function* () {
    const { aperture, browsers, tabs, working } = yield* makeBrowsersHere;
    const { projectId } = yield* working();
    const lost = yield* browsers.create(projectId);
    Object.assign(aperture.sessions.get(lost.sessionId) ?? {}, { observedState: "gone" });
    const wanted = { key: "after a loss", projectId, url: null };
    const refused = yield* Effect.flip(tabs.open({ ...wanted, key: "that one", browserId: lost.id }));
    const seen = {
      lost: lost.id,
      refused: refused.reason,
      id: (yield* tabs.open({ ...wanted, browserId: null })).id,
    };
    expect(seen.refused).toBe("Missing");
    expect(seen.id).not.toBe(seen.lost);
  }).pipe(Effect.scoped),
);

it.live("closes a tab in its browser, and once that wakes if it sleeps", () =>
  Effect.gen(function* () {
    const { aperture, browsers, tabs, working, known } = yield* makeBrowsersHere;
    const { projectId } = yield* working();
    const { id, sessionId } = yield* browsers.create(projectId);
    const there = () => aperture.sessions.get(sessionId)?.tabs.map(({ tab }) => tab);
    yield* tabs.last(id);
    yield* tabs.close({ id, tab: 1 });
    const awake = there();
    yield* browsers.suspend(id);
    yield* tabs.close({ id, tab: 2 });
    const asleep = { there: there(), known: (yield* known(id)).get(2)?.isOpen };
    const state = aperture.sessions.get(sessionId)?.observedState;
    yield* browsers.resume(id);
    yield* tabs.notice(id);
    const seen = { awake, asleep, state, woken: there(), known: (yield* known(id)).get(2)?.isOpen };
    expect(seen.awake).toEqual([2]);
    expect(seen.asleep).toEqual({ there: [2], known: false });
    expect(seen.state).toBe("suspended");
    expect(seen.woken).toEqual([]);
    expect(seen.known).toBe(false);
  }).pipe(Effect.scoped),
);

it.live("knows what agents open and close, and what tabs were called while their browser sleeps", () =>
  Effect.gen(function* () {
    const { aperture, browsers, working, ask, known } = yield* makeBrowsersHere;
    const { thread, projectId } = yield* working();
    const { id, sessionId } = yield* browsers.create(projectId);
    yield* ask(thread, "execute", { code: "return 1", tab: 1 });
    const before = yield* known(id);
    const session = aperture.sessions.get(sessionId);
    if (session !== undefined) {
      session.tabs = [
        { tab: 2, title: "Paid", url: "https://shop.example/paid" },
        { tab: 3, title: "News", url: "https://news.example/" },
      ];
    }
    yield* ask(thread, "execute", { code: "return 2", tab: 2 });
    yield* browsers.suspend(id);
    const listed = yield* ask(thread, "list_browsers");
    const seen = { before: [...before.keys()], after: yield* known(id), listed: listed.text };
    expect(seen.before).toEqual([1, 2]);
    expect(seen.after.get(1)).toMatchObject({ title: "Shop", isOpen: false });
    expect(seen.after.get(2)).toMatchObject({ title: "Paid", isOpen: true });
    expect(seen.after.get(3)).toMatchObject({ title: "News", isOpen: true });
    expect(JSON.parse(seen.listed)).toMatchObject([{ state: "suspended", tabs: [{ tab: 2 }, { tab: 3 }] }]);
  }).pipe(Effect.scoped),
);

it.live("hands on the icon of a page, also while its browser sleeps, and nothing that is no picture", () =>
  Effect.gen(function* () {
    const { aperture, browsers, tabs, working } = yield* makeBrowsersHere;
    const { projectId } = yield* working();
    const usual = aperture.now.icon;
    const { id } = yield* browsers.create(projectId);
    yield* tabs.last(id);
    aperture.now.icon = { type: "text/html", body: new Blob(["<script>"]) };
    const wrong = yield* tabs.icon({ id, tab: 1 });
    aperture.now.icon = usual;
    const icon = yield* tabs.icon({ id, tab: 1 });
    yield* browsers.suspend(id);
    const seen = { wrong, type: icon?.type, asleep: yield* tabs.icon({ id, tab: 2 }), icon };
    expect(seen.wrong).toBeNull();
    expect(seen.type).toBe("image/png");
    // The other tab is of the same site.
    expect(seen.asleep).toEqual(seen.icon);
  }).pipe(Effect.scoped),
);

it.live("takes no icon of another site that a tab has gone to meanwhile", () =>
  Effect.gen(function* () {
    const { aperture, browsers, tabs, working } = yield* makeBrowsersHere;
    const { projectId } = yield* working();
    const { id, sessionId } = yield* browsers.create(projectId);
    yield* tabs.last(id);
    const session = yield* Effect.fromNullishOr(aperture.sessions.get(sessionId));
    session.tabs = [{ tab: 1, title: "News", url: "https://news.example/" }];
    expect(yield* tabs.icon({ id, tab: 1 })).toBeNull();
    // Once Loft knows where the tab is, the icon is that site's.
    yield* tabs.notice(id);
    expect(yield* tabs.icon({ id, tab: 1 })).toMatchObject({ type: "image/png" });
  }).pipe(Effect.scoped),
);
