import { expect, it } from "@effect/vitest";
import { waitUntil } from "@loft/domain/testing/waiting";
import { onlyIn } from "@loft/domain/Zones";
import { HostClosed } from "@loft/plugin/server/PortConnection";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { WAY_OUT } from "../src/browserSettings.ts";
import { proxyAddress, siteIn, WayId, wayOfEnvironment, wayOfProxy } from "../src/Way.ts";
import { HOME, makeBrowsersHere, paged, WORK } from "./browsersHere.ts";

const WHY = "Only that network has it";
const office = {
  id: null,
  name: "office",
  address: "socks5://office.example:1080",
  credential: null,
  zones: onlyIn(HOME),
};

it("takes a proxy and a site however they are written, and nothing else", () => {
  const proxies = {
    "SOCKS5://Office.example": "socks5://office.example:1080",
    "http://10.0.0.5:3128/": "http://10.0.0.5:3128",
    "https://office.example": "https://office.example:443",
    "socks5://mira:tide@office.example": undefined,
    "office.example:1080": undefined,
    "socks5://office.example:0": undefined,
    "http://office.example/path": undefined,
    " WSS+yamux+SOCKS5://Hub.example/proxy/Nimbus/tunnel": "wss+yamux+socks5://hub.example:443/proxy/Nimbus/tunnel",
    "ws+yamux+socks5://10.0.0.5:7000": "ws+yamux+socks5://10.0.0.5:7000/",
    "wss+yamux+socks5://mira:tide@hub.example/tunnel": undefined,
    "wss://hub.example/tunnel": undefined,
  };
  expect(Object.fromEntries(Object.keys(proxies).map((text) => [text, proxyAddress(text)]))).toEqual(proxies);
  const sites = {
    "Wiki.Example.com": "wiki.example.com",
    "*.example.com": "*.example.com",
    "192.168.1.1": "192.168.1.1",
    "https://wiki.example.com": undefined,
    "wiki.example.com:8080": undefined,
    "300.1.1.1": undefined,
  };
  expect(Object.fromEntries(Object.keys(sites).map((text) => [text, siteIn(text)]))).toEqual(sites);
});

it.live("goes out through a server for all sites, while ports of the project stay what they are", () =>
  Effect.gen(function* () {
    const { browsers, tunnels, ways, working, serving, server, visit } = yield* makeBrowsersHere;
    const { projectId } = yield* working();
    yield* serving(projectId, [5173, "own", "own"], [8080, "strange", "strange"]);
    const nimbus = yield* server([HOME], { "wiki.example.com": "the wiki" });
    const browser = yield* browsers.create(projectId);
    const { id: browserId, sessionId } = browser;
    yield* tunnels.go(browser, { site: "*", way: wayOfEnvironment(nimbus.id) });
    yield* tunnels.use(browser);
    const pages = yield* Effect.forEach(
      ["http://wiki.example.com/", "https://wiki.example.com/", "http://localhost:5173/", "http://localhost:8080/"],
      (address) => visit(sessionId, address),
    );
    expect(pages).toEqual([
      "the wiki for wiki.example.com",
      "the wiki for wiki.example.com",
      "own for localhost",
      undefined,
    ]);
    const leads = yield* Effect.forEach(["https://wiki.example.com/", "http://wiki.example.com/"], (url) =>
      tunnels.leadsTo(browser, url),
    );
    expect(leads.map(({ _tag }) => _tag)).toEqual(["Site", "Elsewhere"]);

    // It is gone: nothing goes another way, and who watches is told.
    const told = yield* Effect.forkScoped(Stream.runCollect(Stream.take(ways.blocked, 2)), { startImmediately: true });
    yield* nimbus.goes("it is asleep");
    expect(yield* visit(sessionId, "http://wiki.example.com/")).toBeUndefined();
    yield* nimbus.goes(undefined);
    expect(yield* visit(sessionId, "http://wiki.example.com/")).toBe("the wiki for wiki.example.com");
    const at = { browserId, host: "wiki.example.com", port: 80 };
    expect(yield* Fiber.join(told)).toEqual([
      { ...at, why: `${nimbus.name} can't be reached: it is asleep` },
      { ...at, why: null },
    ]);

    yield* tunnels.go(browser, { site: "*", way: null });
    expect(yield* visit(sessionId, "http://wiki.example.com/")).toBeUndefined();
    expect(yield* visit(sessionId, "http://localhost:5173/")).toBe("own for localhost");
  }).pipe(Effect.scoped),
);

it.live("has a proxy asked by the browser's own server, and lets nothing around one that is gone", () =>
  Effect.gen(function* () {
    const { aperture, browsers, tunnels, ways, working, loginOf, visit } = yield* makeBrowsersHere;
    const { projectId } = yield* working();
    const credential = yield* loginOf("mira", "t/i:de");
    const { id } = yield* ways.save({ ...office, credential });
    const browser = yield* browsers.create(projectId);
    const { sessionId } = browser;
    yield* tunnels.go(browser, { site: "*.example.com", way: wayOfProxy(id) });
    const wiki = visit(sessionId, "https://wiki.example.com/");
    expect(yield* wiki).toBe("through socks5://mira:t%2Fi%3Ade@office.example:1080");
    expect(yield* visit(sessionId, "https://example.org/")).toBeUndefined();

    yield* ways.save({ ...office, id, address: "http://office.example:3128" });
    yield* tunnels.rerouted(wayOfProxy(id));
    expect(yield* wiki).toBe("through http://office.example:3128");

    yield* ways.remove(id);
    yield* tunnels.rerouted(wayOfProxy(id));
    yield* tunnels.use(browser);
    expect(yield* wiki).toBeUndefined();
    expect(aperture.sessions.get(sessionId)?.proxy?.upstreams).toBeUndefined();
    expect(ways.blockedSince(browser.id, 0)).toMatchObject([
      { host: "wiki.example.com", why: "The proxy this browser connects through was removed" },
    ]);
  }).pipe(Effect.scoped),
);

it.live("gives the token of a tunnel to the browser's own server, beside the address", () =>
  Effect.gen(function* () {
    const { browsers, tunnels, ways, working, loginOf, tokenOf, visit } = yield* makeBrowsersHere;
    const { projectId } = yield* working();
    const tunnel = { ...office, address: "wss+yamux+socks5://hub.example/proxy/Nimbus/tunnel" };
    expect(yield* Effect.flip(ways.save(tunnel))).toMatchObject({ detail: "A tunnel needs a token" });
    const login = yield* loginOf("mira", "tide");
    expect(yield* Effect.flip(ways.save({ ...tunnel, credential: login }))).toMatchObject({
      detail: `${login} isn't a token`,
    });
    const token = yield* tokenOf("tide/and:time");
    expect(yield* Effect.flip(ways.save({ ...office, credential: token }))).toMatchObject({
      detail: `${token} isn't a login`,
    });
    const kept = yield* ways.save({ ...tunnel, credential: token });
    // Whoever looks at proxies sees which token, and not what it is.
    expect(kept).toMatchObject({
      address: "wss+yamux+socks5://hub.example:443/proxy/Nimbus/tunnel",
      credential: token,
    });
    const browser = yield* browsers.create(projectId);
    yield* tunnels.go(browser, { site: "*", way: wayOfProxy(kept.id) });
    expect(yield* visit(browser.sessionId, "https://wiki.example.com/")).toBe(
      "through wss+yamux+socks5://hub.example:443/proxy/Nimbus/tunnel with tide/and:time",
    );
  }).pipe(Effect.scoped),
);

it.live("begins a new browser with the way of its place, before its first page", () =>
  Effect.gen(function* () {
    const { aperture, browsers, ways, working } = yield* makeBrowsersHere;
    const { id } = yield* ways.save(office);
    const { projectId } = yield* working({ [WAY_OUT]: wayOfProxy(id) });
    const { id: browserId, sessionId } = yield* browsers.create(projectId);
    expect(aperture.sessions.get(sessionId)?.proxy).toMatchObject({
      rules: [{ match: "*" }],
      upstreams: { [`loft-${id}`]: { url: "socks5://office.example:1080" } },
    });
    expect(yield* ways.ofBrowser(browserId)).toEqual([{ site: "*", way: wayOfProxy(id), name: "office" }]);
    const { projectId: other } = yield* working({ [WAY_OUT]: "aperture" });
    expect(aperture.sessions.get((yield* browsers.create(other)).sessionId)?.proxy).toBeNull();
  }).pipe(Effect.scoped),
);

it.live("keeps the zones apart, also for what was chosen before", () =>
  Effect.gen(function* () {
    const { browsers, tunnels, ways, working, enter, server, visit } = yield* makeBrowsersHere;
    const { projectId } = yield* working();
    const [ours, theirs] = [yield* server([HOME], { "a.example": "a" }), yield* server([WORK], { "a.example": "b" })];
    const { id } = yield* ways.save({ ...office, name: "of-work", zones: onlyIn(WORK) });
    const names = Effect.map(ways.offered({ _tag: "Project", id: projectId }), (all) => all.map(({ name }) => name));
    expect(yield* names).toEqual([ours.name]);
    const browser = yield* browsers.create(projectId);
    for (const way of [wayOfEnvironment(theirs.id), wayOfProxy(id)]) {
      expect(yield* Effect.flip(tunnels.go(browser, { site: "*", way }))).toMatchObject({
        reason: { _tag: "Refused" },
      });
    }
    expect(yield* ways.ofBrowser(browser.id)).toEqual([]);
    yield* tunnels.go(browser, { site: "*", way: wayOfEnvironment(ours.id) });
    yield* enter(projectId, WORK);
    expect(yield* names).toEqual([theirs.name, "of-work"]);
    yield* tunnels.use(browser);
    expect(yield* visit(browser.sessionId, "http://a.example/")).toBeUndefined();
    expect(ways.blockedSince(browser.id, 0)[0]?.why).toContain("isn't available in this thread's zone");
  }).pipe(Effect.scoped),
);

it.live("asks the person before an agent takes a way, and tells the agent what stood in it", () =>
  Effect.gen(function* () {
    const { aperture, host, browsers, ways, working, server, loginOf, ask, visit } = yield* makeBrowsersHere;
    const { thread, projectId } = yield* working();
    const nimbus = yield* server([HOME], { "wiki.example.com": "the wiki" });
    yield* ways.save({ ...office, credential: yield* loginOf("mira", "tide-and-time") });
    const through = `environment/${nimbus.name}`;
    const input = { through, sites: ["*.Example.com"], why: WHY };
    expect(yield* host.intended(thread, "aperture__go_out_through", input)).toMatchObject([
      {
        target: through,
        detail: WHY,
        about: "Only for *.example.com",
        doubt: expect.stringContaining("its own network"),
      },
    ]);
    const unknown = yield* ask(thread, "go_out_through", { through: "environment/other", why: WHY });
    expect(unknown).toMatchObject({
      isError: true,
      text: expect.stringContaining(`${through}, proxy/office, aperture`),
    });

    expect(yield* ask(thread, "go_out_through", input)).toMatchObject({ isError: false });
    // It is so already, and the way back is nobody's to allow.
    expect(yield* host.intended(thread, "aperture__go_out_through", input)).toEqual([]);
    expect(yield* host.intended(thread, "aperture__go_out_through", { ...input, through: "aperture" })).toEqual([]);
    const [browser] = yield* browsers.ofProject(projectId);
    const { id, sessionId } = yield* Effect.fromNullishOr(browser);
    expect(yield* visit(sessionId, "http://wiki.example.com/")).toBe("the wiki for wiki.example.com");

    yield* nimbus.goes("it is asleep");
    aperture.now.runs = () => "tab: 2";
    const looking = yield* Effect.forkScoped(ask(thread, "execute", { code: "return 1" }));
    yield* visit(sessionId, "http://wiki.example.com/").pipe(
      Effect.andThen(Effect.sync(() => looking.pollUnsafe() !== undefined)),
      waitUntil("the code to be through", (isOver) => isOver),
    );
    const listed = yield* ask(thread, "list_browsers");
    expect(JSON.parse(listed.text)).toMatchObject([{ browser: id, goesOutThrough: { "*.example.com": through } }]);
    yield* ask(thread, "go_out_through", { through: "proxy/office", why: WHY });
    expect((yield* ask(thread, "list_browsers")).text).not.toContain("tide-and-time");
  }).pipe(Effect.scoped),
);

it.live("goes out through what another plugin has, for as long as that runs", () =>
  Effect.gen(function* () {
    const { host, browsers, tunnels, ways, working, offer, ask, visit } = yield* makeBrowsersHere;
    const { thread, projectId } = yield* working();
    const running = yield* Scope.make();
    const hosts = [
      { row: "1", name: "web-1", zones: onlyIn(HOME), whyNot: null },
      { row: "2", name: "web-2", zones: onlyIn(WORK), whyNot: null },
      { row: "3", name: "web-3", zones: onlyIn(HOME), whyNot: "Nobody has trusted its key yet" },
    ];
    yield* offer("ssh", {
      title: "SSH hosts",
      list: Effect.succeed(hosts),
      connect: (row, to) =>
        to.host === "wiki.example.com" ? paged(`${row} asks`) : Effect.fail(new HostClosed({ detail: "No answer" })),
    }).pipe(Scope.provide(running));
    const here = ways.offered({ _tag: "Project", id: projectId });
    expect((yield* here).map(({ id, kindName, name }) => [id, kindName, name])).toEqual([
      ["ssh/1", "SSH hosts", "web-1"],
      ["ssh/3", "SSH hosts", "web-3"],
    ]);
    const browser = yield* browsers.create(projectId);
    const wiki = visit(browser.sessionId, "http://wiki.example.com/");
    const input = { through: "ssh/web-1", why: WHY };
    expect(yield* host.intended(thread, "aperture__go_out_through", input)).toMatchObject([
      { target: "ssh/web-1", doubt: expect.stringContaining("web-1 reaches") },
    ]);
    expect(yield* ask(thread, "go_out_through", input)).toMatchObject({ isError: false });
    expect(yield* wiki).toBe("1 asks for wiki.example.com");
    expect((yield* ask(thread, "list_browsers")).text).toContain('"*":"ssh/web-1"');
    const untrusted = yield* ask(thread, "go_out_through", { through: "ssh/web-3", why: WHY });
    expect(untrusted).toMatchObject({ isError: true, text: expect.stringContaining("Nobody has trusted its key") });
    const strange = yield* Effect.flip(tunnels.go(browser, { site: "*", way: WayId.make("ssh/2") }));
    expect(strange.message).toContain("isn't available in this thread's zone");

    yield* Scope.close(running, Exit.void);
    expect(yield* here).toEqual([]);
    // What it goes through is known for a few seconds, and then no more.
    yield* wiki.pipe(waitUntil("nothing to come through it", (page) => page === undefined));
    expect(ways.blockedSince(browser.id, 0).at(-1)?.why).toContain("its plugin is off");
  }).pipe(Effect.scoped),
);
