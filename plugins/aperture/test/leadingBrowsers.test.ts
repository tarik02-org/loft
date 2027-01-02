import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { makeBrowsersHere } from "./browsersHere.ts";

// That what a command listens on is its conversation's own is in `listening.test.ts` of the server.

it.live("leads a browser to what its conversation listens on, by all its names, and to nothing else", () =>
  Effect.gen(function* () {
    const { browsers, ports, working, serving, ask, visit } = yield* makeBrowsersHere;
    const { thread, projectId } = yield* working();
    const { id: environmentId, name } = yield* serving(projectId, [5173, "own", "own"], [8080, "strange", "strange"]);
    expect(yield* ask(thread, "open_browser", { url: "http://localhost:5173/" })).toMatchObject({ isError: false });
    const refused = yield* ask(thread, "open_browser", { url: "http://localhost:8080/" });
    expect(refused.text).toContain(`Port 8080 of ${name} is not open to browsers`);
    expect((yield* ask(thread, "open_browser", { url: "http://localhost:1/" })).text).toContain(
      `Nothing listens on port 1 of ${name}`,
    );
    const [browser] = yield* browsers.ofProject(projectId);
    const { id, sessionId } = yield* Effect.fromNullishOr(browser);
    const pages = yield* Effect.forEach(
      ["localhost:5173", `${name}.localhost:5173`, "127.0.0.1:5173", "localhost:8080", "nowhere.localhost:5173"],
      (at) => visit(sessionId, `http://${at}/`),
    );
    expect(pages).toEqual([
      "own for localhost",
      `own for ${name}.localhost`,
      "own for 127.0.0.1",
      undefined,
      undefined,
    ]);
    expect(ports.missedSince(id, 0).map(({ port, why }) => [port, why])).toEqual([
      [8080, "notOpen"],
      [5173, "away"],
    ]);
    yield* ports.open({ projectId, environmentId, port: 8080 });
    expect(yield* visit(sessionId, "http://localhost:8080/")).toBe("strange for localhost");
    yield* ports.close({ projectId, environmentId, port: 8080 });
    expect(yield* visit(sessionId, "http://localhost:8080/")).toBeUndefined();
  }).pipe(Effect.scoped),
);

it.live("says which port a page asked for in vain, also when the code fails by it", () =>
  Effect.gen(function* () {
    const { aperture, browsers, working, serving, ask, visit } = yield* makeBrowsersHere;
    const { thread, projectId } = yield* working();
    const { name } = yield* serving(projectId, [8080, "strange", "strange"]);
    yield* ask(thread, "open_browser");
    const [browser] = yield* browsers.ofProject(projectId);
    const { sessionId } = yield* Effect.fromNullishOr(browser);
    aperture.now.opening = Effect.asVoid(Effect.orDie(visit(sessionId, "http://localhost:8080/")));
    aperture.now.runs = () => {
      throw new Error("net::ERR_SOCKS_CONNECTION_FAILED");
    };

    const failed = yield* ask(thread, "execute", { code: "await page.goto('http://localhost:8080/')" });
    expect(failed.isError).toBe(true);
    expect(failed.text).toContain("ERR_SOCKS_CONNECTION_FAILED");
    expect(failed.text).toContain(
      `port 8080 of ${name}, which is not open to browsers. \`aperture__open_port\` opens it`,
    );
  }).pipe(Effect.scoped),
);

it.live(
  "has an address stand for a port in the browsers of its conversation, and keeps the routing that was there",
  () =>
    Effect.gen(function* () {
      const { aperture, browsers, ports, tunnels, working, serving, visit } = yield* makeBrowsersHere;
      const { projectId } = yield* working();
      const { id: environmentId } = yield* serving(projectId, [5173, "own", "own"]);
      const browser = yield* browsers.create(projectId);
      const session = aperture.sessions.get(browser.sessionId);
      const theirs = { match: "*.corp", via: "refuse" };
      Object.assign(session ?? {}, { proxy: { rules: [theirs] } });
      const place = { projectId, environmentId, port: 5173 };
      for (const address of ["https://App.Example.com/", "*.example.com", "app.test:8080"]) {
        yield* ports.lead({ ...place, address });
      }
      yield* tunnels.use(browser);
      const pages = yield* Effect.forEach(
        [
          "https://app.example.com/",
          "http://app.example.com/",
          "http://deep.er.example.com/",
          "https://deep.example.com/",
          "http://app.test:8080/",
          "http://app.test/",
        ],
        (address) => visit(browser.sessionId, address),
      );
      expect(pages).toEqual([
        "own for app.example.com",
        // Only its HTTPS was named by itself, and the pattern is about both.
        "own for app.example.com",
        "own for deep.er.example.com",
        "own for deep.example.com",
        "own for app.test",
        undefined,
      ]);
      // A name by itself comes before all that is below another, and all of these before what was there.
      const order = session?.proxy?.rules.map(({ match }) => match) ?? [];
      expect(order).toContain("app.example.com:443");
      expect(order.indexOf("app.example.com:443")).toBeLessThan(order.indexOf("*.example.com:443"));
      expect(order.at(-1)).toBe(theirs.match);
      yield* ports.unlead({ projectId, address: "app.test:8080" });
      yield* tunnels.refresh(projectId);
      expect(yield* visit(browser.sessionId, "http://app.test:8080/")).toBeUndefined();
      yield* tunnels.leave(browser);
      expect(session?.proxy).toEqual({ rules: [theirs] });
      const own = yield* Effect.flip(ports.lead({ ...place, address: "https://studio.localhost" }));
      expect(own.reason._tag).toBe("Refused");
    }).pipe(Effect.scoped),
);

it.live("says of what a person is asked what it opens, and what goes to a port with the name of a site", () =>
  Effect.gen(function* () {
    const { aperture, browsers, ports, host, working, serving, ask } = yield* makeBrowsersHere;
    const { thread, projectId, server } = yield* working();
    const { name } = yield* serving(projectId, [5173, "own", "own"], [8080, "strange", "strange"]);
    const { id: sessionId } = aperture.add({ label: "Mira's own" });
    yield* browsers.attach({ projectId, serverId: server.id, sessionId, goes: false });
    const intended = (tool: string, input: object) => host.intended(thread, `aperture__${tool}`, input);
    const why = "To look at it";
    expect(yield* intended("open_port", { port: 5173, why })).toEqual([]);
    expect(yield* intended("open_port", { port: 8080, why })).toMatchObject([{ target: `${name}:8080`, detail: why }]);
    const taking = (address: string) => intended("use_address", { address, port: 5173, why });
    expect(yield* taking("app.test")).toMatchObject([{ category: "write", target: "app.test" }]);
    expect(yield* taking("*.example.com")).toMatchObject([{ category: "dangerous", target: "*.example.com" }]);
    expect(yield* taking("https://github.com")).toMatchObject([
      {
        category: "dangerous",
        target: "github.com",
        doubt: expect.stringMatching(/gets the cookies .* for github\.com\. You attached “Mira's own”/),
      },
    ]);
    expect(yield* ask(thread, "use_address", { address: "app.test", port: 5173, why })).toMatchObject({
      isError: false,
    });
    expect((yield* ports.led(projectId)).map(({ address }) => address)).toEqual(["app.test"]);
    expect(yield* intended("use_address", { address: "app.test", port: 5173, why, ends: true })).toEqual([]);
  }).pipe(Effect.scoped),
);

it.live("knows a real site from a port that has its address, also before the session goes by it", () =>
  Effect.gen(function* () {
    const { aperture, browsers, ports, tunnels, working, serving } = yield* makeBrowsersHere;
    const { projectId } = yield* working();
    const { id: environmentId, name: environment } = yield* serving(projectId, [5173, "own", "own"]);
    const browser = yield* browsers.create(projectId);
    const rules = [{ match: "wiki.example.com", via: "local", to: "10.0.0.5:3000", tls: true }];
    Object.assign(aperture.sessions.get(browser.sessionId) ?? {}, { proxy: { rules } });
    const shop = "https://shop.example.com/login";
    const leadsTo = (url: string) => tunnels.leadsTo(browser, url);
    const [site, at] = [{ _tag: "Site" }, { _tag: "Port", environmentId, environment, port: 5173 }];
    expect(yield* leadsTo(shop)).toEqual(site);
    yield* ports.lead({ projectId, environmentId, port: 5173, address: "https://shop.example.com" });
    expect(yield* leadsTo(shop)).toEqual(at);
    yield* tunnels.use(browser);
    expect(yield* Effect.forEach([shop, "http://localhost:5173/"], leadsTo)).toEqual([at, at]);
    expect(yield* leadsTo("https://wiki.example.com/")).toEqual({ _tag: "Elsewhere" });
    yield* ports.unlead({ projectId, address: "https://shop.example.com" });
    // The session still goes by it.
    expect(yield* leadsTo(shop)).toEqual(at);
    yield* tunnels.refresh(projectId);
    expect(yield* leadsTo(shop)).toEqual(site);
  }).pipe(Effect.scoped),
);
