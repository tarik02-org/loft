import { PIXEL } from "@loft/domain/testing/pixel";
import { waitUntil } from "@loft/domain/testing/waiting";
import { expect, it } from "@effect/vitest";
import { isSecretHandle, secretHandleOf } from "@loft/domain/SecretHandle";
import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";

import { BrowserId, ServerId } from "../src/Browser.ts";
import { mentionOf } from "../src/mention.ts";
import { APERTURE_TOKEN, TICKET } from "../src/testing/fakeAperture.ts";
import { makeBrowsersHere } from "./browsersHere.ts";

/** Until the session is gone at Aperture. */
const gone = (sessions: ReadonlyMap<string, unknown>, id: string) =>
  Effect.sync(() => sessions.has(id)).pipe(waitUntil(`the end of session ${id}`, (isThere) => !isThere));

it.live("takes a token only if it may make sessions, and finds the workspace there by its name", () =>
  Effect.gen(function* () {
    const { aperture, servers, add, tokenOf } = yield* makeBrowsersHere;
    const wrong = yield* Effect.flip(Effect.flatMap(tokenOf("apc_other"), add));
    const token = yield* tokenOf();
    aperture.now.scopes = ["sessions:read"];
    const weak = yield* Effect.flip(add(token));
    aperture.now.scopes = ["sessions:write"];
    const nowhere = yield* Effect.flip(add(token, "Nobody's"));
    const before = (yield* servers.list).length;
    const added = yield* add(token, "Team");
    const seen = { reasons: [wrong.reason, weak.reason, nowhere.reason], before, added };
    expect(seen.reasons).toEqual(["SignIn", "Forbidden", "Missing"]);
    expect(seen.before).toBe(0);
    expect(seen.added).toMatchObject({ address: aperture.origin, account: "Loft bot", place: "Team" });
  }).pipe(Effect.scoped),
);

it.live("tells since when an Aperture answers, and what went wrong with it last", () =>
  Effect.gen(function* () {
    const { aperture, servers, browsers, working } = yield* makeBrowsersHere;
    const { projectId, server } = yield* working();
    const facts = Effect.map(servers.statuses, (all) => {
      const { status } = all.find(({ key }) => key === server.id) ?? {};
      return new Map(status?.facts.map(({ name, value }) => [name, value]));
    });
    yield* servers.look(server.id);
    const well = yield* facts;
    aperture.now.isAway = true;
    yield* Effect.flip(browsers.attachable(projectId));
    const away = yield* facts;
    aperture.now.isAway = false;
    yield* browsers.attachable(projectId);
    const back = yield* facts;
    expect([...well.keys()]).toEqual(["Server", "Last answer"]);
    expect(well.get("Server")).toMatchObject({ text: "Answers", since: expect.any(Number) });
    expect([...away.keys()]).toEqual(["Last answer", "Last trouble"]);
    expect(away.get("Last trouble")).toMatchObject({ what: expect.stringContaining("did not answer"), until: null });
    expect([...back.keys()]).toEqual(["Server", "Last answer", "Last trouble"]);
    expect(back.get("Last trouble")).toMatchObject({ until: expect.any(Number) });
  }).pipe(Effect.scoped),
);

it.live("asks an Aperture for nothing while it is turned off, and goes on with the same browsers", () =>
  Effect.gen(function* () {
    const { aperture, servers, browsers, working, turn, ask } = yield* makeBrowsersHere;
    const { thread, projectId, server } = yield* working();
    const browser = yield* browsers.create(projectId);
    yield* turn(server.id, true);
    aperture.now.isAway = true;
    yield* servers.look(server.id);
    expect((yield* ask(thread, "execute", { code: "return 1" })).text).toContain("is turned off in Settings.");
    expect((yield* Effect.flip(browsers.admit(browser.id))).detail).toContain("is turned off in Settings.");
    expect(yield* browsers.states(projectId)).toEqual([]);
    // It would be counted if it were asked.
    expect(aperture.now.missed).toBe(0);
    expect(yield* browsers.ofProject(projectId)).toEqual([browser]);
    aperture.now.isAway = false;
    yield* turn(server.id, false);
    expect(yield* browsers.states(projectId)).toEqual([{ id: browser.id, state: "running" }]);
  }).pipe(Effect.scoped),
);

it.live("deletes the sessions that Loft made with their project, and others only if a person said so", () =>
  Effect.gen(function* () {
    const { aperture, browsers, rows, working, removeProject } = yield* makeBrowsersHere;
    const { projectId, server } = yield* working();
    const own = yield* browsers.create(projectId);
    const [lent, given] = [aperture.add({ label: "Mine" }), aperture.add({ label: "Take it" })];
    const at = { projectId, serverId: server.id };
    yield* browsers.attach({ ...at, sessionId: lent.id, goes: false });
    yield* browsers.attach({ ...at, sessionId: given.id, goes: true });
    // Aperture is away as the project goes, and is asked again.
    aperture.now.isAway = true;
    yield* removeProject(projectId);
    yield* Effect.sync(() => aperture.now.missed).pipe(waitUntil("Aperture to be asked", (count) => count > 0));
    expect(aperture.sessions.has(own.sessionId)).toBe(true);
    aperture.now.isAway = false;
    yield* gone(aperture.sessions, own.sessionId);
    yield* gone(aperture.sessions, given.id);
    yield* Effect.sync(() => rows.browsers.size).pipe(waitUntil("all to be forgotten", (count) => count === 0));
    expect(aperture.sessions.has(lent.id)).toBe(true);
  }).pipe(Effect.scoped),
);

it.live("deletes one that was made as the server stopped, and nobody was told of", () =>
  Effect.gen(function* () {
    const { aperture, rows, working } = yield* makeBrowsersHere;
    const { projectId, server } = yield* working();
    const id = BrowserId.make("unmade");
    const lost = aperture.add({ tags: { loft: id } });
    const long = Date.now() - 4 * 60_000;
    const unmade = {
      id,
      serverId: server.id,
      projectId,
      sessionId: null,
      label: "Browser 1",
      isMade: true,
      goes: true,
    };
    rows.browsers.set(id, { ...unmade, createdAt: long, usedAt: long, tunnel: null });
    yield* gone(aperture.sessions, lost.id);
    yield* Effect.sync(() => rows.browsers.size).pipe(waitUntil("it to be forgotten", (count) => count === 0));
  }).pipe(Effect.scoped),
);

it.live("keeps nothing of one that Aperture did not make, unless nobody knows whether it did", () =>
  Effect.gen(function* () {
    const { aperture, browsers, rows, signInWith, working } = yield* makeBrowsersHere;
    const { projectId, server } = yield* working();
    aperture.now.isAway = true;
    expect(yield* Effect.flip(browsers.create(projectId))).toMatchObject({ reason: "Unavailable" });
    expect(rows.browsers.size).toBe(1);
    aperture.now.isAway = false;
    yield* signInWith(server.credential, "apc_other");
    expect(yield* Effect.flip(browsers.create(projectId))).toMatchObject({ reason: "SignIn" });
    expect(rows.browsers.size).toBe(1);
    expect(yield* browsers.ofProject(projectId)).toEqual([]);
  }).pipe(Effect.scoped),
);

it.live("has agents work only on Apertures that their conversation has now", () =>
  Effect.gen(function* () {
    const { aperture, browsers, ask, sendAway, working } = yield* makeBrowsersHere;
    const { thread, projectId } = yield* working();
    yield* browsers.create(projectId);
    yield* sendAway(projectId);
    expect(yield* ask(thread, "execute", { code: "return 1" })).toMatchObject({
      isError: true,
      text: expect.stringContaining("has no browser yet"),
    });
    expect(aperture.workshop.calls).toEqual([]);
  }).pipe(Effect.scoped),
);

it.live("removes one with its session, unless another project works with that or it is somebody's own", () =>
  Effect.gen(function* () {
    const { aperture, browsers, add, tokenOf, threadWith } = yield* makeBrowsersHere;
    const server = yield* Effect.flatMap(tokenOf(), add);
    const [{ projectId }, { projectId: other }] = [yield* threadWith([server]), yield* threadWith([server])];
    const own = yield* browsers.create(projectId);
    const shared = yield* browsers.attach({
      projectId: other,
      serverId: server.id,
      sessionId: own.sessionId,
      goes: true,
    });
    yield* browsers.remove(own.id);
    expect(aperture.sessions.has(own.sessionId)).toBe(true);
    yield* browsers.remove(shared.id);
    expect(aperture.sessions.has(own.sessionId)).toBe(false);
    const lent = aperture.add({ label: "Mine" });
    const { id } = yield* browsers.attach({ projectId, serverId: server.id, sessionId: lent.id, goes: false });
    yield* browsers.remove(id);
    expect([aperture.sessions.has(lent.id), yield* browsers.ofProject(projectId)]).toEqual([true, []]);
    // One of an Aperture that is for other zones is none for it.
    const elsewhere = { projectId, serverId: ServerId.make("another"), sessionId: lent.id, goes: false };
    expect(yield* Effect.flip(browsers.attach(elsewhere))).toMatchObject({ reason: "Refused" });
  }).pipe(Effect.scoped),
);

it.live("lets agents work in one browser, which the person is shown once", () =>
  Effect.gen(function* () {
    const { browsers, working, ask, asked } = yield* makeBrowsersHere;
    const { thread, projectId } = yield* working();
    const uses = yield* browsers.uses.pipe(
      Stream.take(2),
      Stream.runCollect,
      Effect.forkScoped({ startImmediately: true }),
    );
    const opened = yield* ask(thread, "open_browser");
    const again = yield* ask(thread, "open_browser");
    const executed = yield* ask(thread, "execute", { code: "return 1", tab: 2, timeout: 5 });
    const shot = yield* ask(thread, "screenshot");
    const other = yield* ask(thread, "open_browser", { isNew: true });
    const seen = {
      opened,
      again,
      executed,
      shot,
      other,
      uses: yield* Fiber.join(uses),
      count: (yield* browsers.ofProject(projectId)).length,
    };
    const [first, second] = [JSON.parse(seen.opened.text), JSON.parse(seen.again.text)];
    expect(first).toMatchObject({
      tabs: [
        { tab: 1, title: "Shop" },
        { tab: 2, title: "Cart" },
      ],
    });
    expect(second.browser).toBe(first.browser);
    expect(asked("execute").at(-1)).toEqual({ code: "return 1", tab: 2, timeoutMs: 5000 });
    expect(seen.executed).toMatchObject({ isError: false, text: "called execute" });
    expect(seen.shot).toMatchObject({ isError: false });
    expect(JSON.parse(seen.shot.text)).toEqual({ tab: 2, title: "Cart", url: "https://shop.example/cart" });
    expect(seen.uses.map(({ browser }) => browser.id)).toEqual([first.browser, JSON.parse(seen.other.text).browser]);
    expect(seen.count).toBe(2);
    expect(JSON.stringify(seen)).not.toContain(APERTURE_TOKEN);
  }).pipe(Effect.scoped),
);

it.live("puts pictures into files, of a tab and those that code answers with", () =>
  Effect.gen(function* () {
    const { aperture, working, ask, files } = yield* makeBrowsersHere;
    const { thread } = yield* working();
    yield* ask(thread, "open_browser");
    const at = "workspace";
    const shot = yield* ask(thread, "screenshot", { to: { at, path: "shots/cart.png" } });
    aperture.now.runs = () => ({ text: "tab: 2", pictures: [PIXEL, PIXEL] });
    const code = "return [await page.screenshot(), await page.screenshot()]";
    const both = yield* ask(thread, "execute", { code, tab: 2, to: { at, path: "shots/a.b/page.png" } });
    expect(shot).toMatchObject({ isError: false, images: [{}] });
    expect(JSON.parse(shot.text)).toMatchObject({ tab: 2, file: "shots/cart.png" });
    expect(both).toMatchObject({ isError: false, images: [{}, {}] });
    expect(both.text).toContain("shots/a.b/page.png, shots/a.b/page-2.png");
    expect([...files.keys()]).toEqual([
      "workspace:shots/cart.png",
      "workspace:shots/a.b/page.png",
      "workspace:shots/a.b/page-2.png",
    ]);
    expect(files.get("workspace:shots/a.b/page-2.png")).toEqual(PIXEL);

    // It must not look as if there were a file, nor as if the code had not run.
    const refused = yield* ask(thread, "execute", { code, tab: 2, to: { at, path: "/skills/a.png" } });
    aperture.now.runs = () => "tab: 2\ndone";
    const none = yield* ask(thread, "execute", { code: "return 1", tab: 2, to: { at, path: "none.png" } });
    expect(refused).toMatchObject({
      isError: true,
      text: expect.stringMatching(/code ran.*Nobody can write[^]*tab: 2/),
    });
    expect(none).toMatchObject({ isError: true, text: expect.stringMatching(/code ran.*no picture[^]*done/) });
  }).pipe(Effect.scoped),
);

it.live.each(["deleted", "lost"])("opens another browser in the place of one that was %s, and says so", (how) =>
  Effect.gen(function* () {
    const { aperture, browsers, working, ask } = yield* makeBrowsersHere;
    const { thread, projectId } = yield* working();
    const { id, label, sessionId } = yield* browsers.create(projectId);
    if (how === "deleted") {
      aperture.sessions.delete(sessionId);
    } else {
      Object.assign(aperture.sessions.get(sessionId) ?? {}, { observedState: "gone" });
    }
    const named = yield* ask(thread, "open_browser", { browser: id });
    const opened = yield* ask(thread, "open_browser", { url: "https://shop.example/" });
    const again = yield* ask(thread, "open_browser");
    const [first = ""] = opened.text.split("\n");
    expect(named).toMatchObject({ isError: true });
    expect(opened).toMatchObject({ isError: false });
    expect(JSON.parse(first)).toMatchObject({
      note: `${label} is gone. This is a new one, without its tabs and sign-ins.`,
    });
    expect(JSON.parse(first).browser).not.toBe(id);
    expect(JSON.parse(again.text)).toMatchObject({ browser: JSON.parse(first).browser });
    expect(JSON.parse(again.text)).not.toHaveProperty("note");
  }).pipe(Effect.scoped),
);

it.live("tells in which tabs an agent works, until its turn is over", () =>
  Effect.gen(function* () {
    const { browsers, host, working, ask } = yield* makeBrowsersHere;
    const { thread } = yield* working();
    const opened = JSON.parse((yield* ask(thread, "open_browser")).text);
    const told = yield* browsers.atWork.pipe(
      Stream.take(3),
      Stream.runCollect,
      Effect.forkScoped({ startImmediately: true }),
    );
    yield* ask(thread, "execute", { code: "return 1", tab: 2 });
    yield* host.settle(thread);
    expect(yield* Fiber.join(told)).toEqual([[], [{ id: opened.browser, tab: 2 }], []]);
  }).pipe(Effect.scoped),
);

it.live("shows a browser that a message speaks of to agents of its own conversation, without waking it", () =>
  Effect.gen(function* () {
    const { aperture, browsers, host, threadWith, working } = yield* makeBrowsersHere;
    const { thread, projectId, server } = yield* working();
    const { id, sessionId } = yield* browsers.create(projectId);
    const read = (by: typeof thread, tab?: number) => {
      const mention = mentionOf(id, tab);
      return host.readMention(by, mention.kind, mention.id);
    };
    const shown = yield* read(thread, 1);
    expect(shown).toMatchObject({ isError: false, text: expect.stringContaining('"title":"Shop"') });
    // Another conversation may use the same Aperture.
    const refused = yield* read((yield* threadWith([server])).thread);
    expect(refused.isError).toBe(true);
    expect(refused.text).not.toContain("Shop");
    yield* browsers.suspend(id);
    expect(yield* read(thread)).toMatchObject({ isError: true, text: "This browser is suspended" });
    expect(aperture.sessions.get(sessionId)?.desiredState).toBe("suspended");
  }).pipe(Effect.scoped),
);

it.live("gives the app tickets into a session, wakes one that sat unused, and leaves a suspended one alone", () =>
  Effect.gen(function* () {
    const { aperture, browsers, working } = yield* makeBrowsersHere;
    const { projectId } = yield* working();
    const browser = yield* browsers.create(projectId);
    const session = aperture.sessions.get(browser.sessionId);
    if (session !== undefined) {
      session.observedState = "suspended";
    }
    const admitted = yield* browsers.admit(browser.id);
    const woken = session?.observedState;
    yield* browsers.suspend(browser.id);
    const refused = yield* Effect.flip(browsers.admit(browser.id));
    yield* browsers.resume(browser.id);
    yield* browsers.admit(browser.id);
    const seen = { admission: admitted, woken, refused: refused.reason, sessionId: browser.sessionId };

    const { goodFor, ...admission } = seen.admission;
    expect(admission).toEqual({ url: `${aperture.origin}/n/node/sessions/${seen.sessionId}`, ticket: TICKET });
    expect(goodFor / 60_000).toBeCloseTo(10, 0);
    expect(seen).toMatchObject({ woken: "running", refused: "Suspended" });
    // No files, recordings, DevTools or automation for a page of another origin.
    expect(aperture.allowed[0]).toEqual({ input: "rw", tabs: "rw", lease: "rw", clipboard: "rw", sound: "r" });
  }).pipe(Effect.scoped),
);

it.live("has new browsers sleep when a place says, and says which Aperture does not allow it", () =>
  Effect.gen(function* () {
    const { aperture, servers, browsers, working } = yield* makeBrowsersHere;
    const { projectId, server } = yield* working({ "aperture/sleeps-after": 240 });
    const free = yield* servers.refusedSleep(null);
    const first = yield* browsers.create(projectId);
    aperture.now.longestIdle = 3600;
    const second = yield* browsers.create(projectId);
    const refused = yield* servers.refusedSleep(4 * 3600);
    const never = yield* servers.refusedSleep(null);
    const short = yield* servers.refusedSleep(1800);
    const { status } = (yield* servers.statuses).find(({ key }) => key === server.id) ?? {};
    const usual = yield* working();
    const third = yield* browsers.create(usual.projectId);
    const idleOf = ({ sessionId }: { readonly sessionId: string }) => aperture.sessions.get(sessionId)?.idle;
    expect([first, second, third].map(idleOf)).toEqual([4 * 3600, undefined, undefined]);
    expect([free, short]).toEqual([[], []]);
    expect(refused).toContain(`${server.name} allows 1 hour at most`);
    expect(never).toEqual(refused);
    // It has answered, though not what was wanted.
    expect(status?.facts.map(({ name }) => name)).toContain("Server");
  }).pipe(Effect.scoped),
);

it.live("makes one on the main Aperture that a person may use, which agents have by that, or on one by its name", () =>
  Effect.gen(function* () {
    const { servers, browsers, add, tokenOf, threadWith, ask } = yield* makeBrowsersHere;
    const [main, other] = [yield* Effect.flatMap(tokenOf(), add), yield* Effect.flatMap(tokenOf(), add)];
    const { thread, projectId } = yield* threadWith([main, other], { areHere: false });
    // Nobody has brought one in, so an agent has none.
    expect(yield* ask(thread, "open_browser")).toMatchObject({
      isError: true,
      text: expect.stringContaining("no Aperture"),
    });
    expect((yield* browsers.create(projectId)).serverId).toBe(main.id);
    expect((yield* servers.hereIn(projectId)).map(({ id }) => id)).toEqual([main.id]);
    const both = yield* threadWith([main, other]);
    expect((yield* ask(both.thread, "open_browser", { aperture: other.name })).text).toContain(
      `"aperture":"${other.name}"`,
    );
    expect((yield* browsers.ofProject(both.projectId)).map(({ serverId }) => serverId)).toEqual([other.id]);
    expect(yield* ask(both.thread, "open_browser", { aperture: "nowhere" })).toMatchObject({
      isError: true,
      text: expect.stringContaining("no Aperture nowhere"),
    });
  }).pipe(Effect.scoped),
);

it.live("redacts evident tokens from aperture__execute into opaque handles in scripts and stars outside", () =>
  Effect.gen(function* () {
    const { aperture, working, ask } = yield* makeBrowsersHere;
    const { thread } = yield* working();
    yield* ask(thread, "open_browser");
    const bot = ["xoxb", "1234567890", "abcdefghijklmnopqrstuvwx"].join("-");
    const app = ["xapp", "1", "A123456", "7890123", "abcdef0123456789"].join("-");
    aperture.now.runs = () => `tab: 2\nbot=${bot}\napp=${app}`;

    // Outside codemode: stars replace tokens, plaintext never returned.
    const outside = yield* ask(thread, "execute", { code: "return tokens", tab: 2 });
    expect(outside.isError).toBe(false);
    expect(outside.text).toBe("tab: 2\nbot=***\napp=***");
    expect(outside.text).not.toContain(bot);
    expect(outside.text).not.toContain(app);

    // Inside codemode: CallSecrets stores redacted secrets and returns opaque loft:secret/<id> handles.
    const stored = new Map<string, string>();
    const vault: Tool.SecretVault = {
      store: (secret) =>
        Effect.sync(() => {
          const handle = secretHandleOf(`aperture00${stored.size + 1}`);
          stored.set(handle, Redacted.value(secret));
          return handle;
        }),
      redact: (text) =>
        Effect.sync(() =>
          text.replaceAll(bot, secretHandleOf("aperture001")).replaceAll(app, secretHandleOf("aperture002")),
        ),
      resolve: () => Effect.succeed(undefined),
    };
    const inside = yield* ask(thread, "execute", { code: "return tokens", tab: 2 }).pipe(
      Effect.provideService(Tool.CallSecrets, vault),
    );
    expect(inside.isError).toBe(false);
    expect(inside.text).toBe("tab: 2\nbot=loft:secret/aperture001\napp=loft:secret/aperture002");
    expect(inside.text).not.toContain(bot);
    expect(inside.text).not.toContain(app);
    expect(isSecretHandle("loft:secret/aperture001")).toBe(true);
  }).pipe(Effect.scoped),
);
