import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import type { ToolOutput } from "@loft/engine/Tool";
import type { JsonObject } from "@loft/mcp/McpContent";
import { Caller } from "@loft/plugin/server/Caller";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Schema from "effect/Schema";

import { isBlank, NEW_TAB } from "../../Browser.ts";
import type { ApertureProblem, Browser } from "../../Browser.ts";
import type { Missed } from "../../Port.ts";
import { nameOfWay, partsOfWay } from "../../Way.ts";
import { Browsers } from "../Browsers.ts";
import { makeChosen } from "../chosen.ts";
import { Ports } from "../Ports.ts";
import { Servers } from "../Servers.ts";
import { openTab, runCode, sizeTab } from "../session.ts";
import type { SessionRoutes, Target } from "../session.ts";
import { shownTab } from "../shownTab.ts";
import { Tabs } from "../Tabs.ts";
import { Tunnels } from "../Tunnels.ts";
import { Ways } from "../Ways.ts";
import { makeKeeping, To } from "./keeping.ts";
import type { Place } from "./keeping.ts";
import { Chosen, cut, encodeAnswer, failing, linkBrowser, makeKit, tabsOf } from "./kit.ts";

const DEFAULT_SECONDS = 60;
const MOST_SECONDS = 600;
/** When tabs are looked at while a call still runs, so that the person sees early what a long one has opened. */
const EARLY = Duration.seconds(2);
/** The agent waits no longer than this for Loft to look at the tabs. */
const LOOKING = Duration.seconds(3);

const encodeText = Schema.encodeSync(Schema.fromJsonString(Schema.String));

const TAB = "The number of a tab, as `open_browser` and `execute` tell it.";

const about = ({ id, label, isMade }: Browser) => ({
  browser: id,
  name: label,
  ...(isMade ? {} : { note: "A person attached it. It may be signed in to their accounts." }),
});
const Told = {
  browser: Schema.String.annotate({ description: "Its ID" }),
  name: Schema.String,
  note: Schema.optionalKey(Schema.String),
  goesOutThrough: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)).annotate({
    description: "By site, `*` for all, where it is not the server of the browser itself.",
  }),
};
const ToldTabs = Schema.Array(Schema.Struct({ tab: Schema.Int, title: Schema.String, url: Schema.String }));
const Listed = Schema.Struct({ state: Schema.String, ...Told, tabs: ToldTabs });
const Opened = Schema.Struct({
  ...Told,
  aperture: Schema.optionalKey(Schema.String),
  said: Schema.optionalKey(Schema.String),
  tabs: ToldTabs,
});

const wordsOf = ({ name, port, why }: Missed): string => {
  switch (why) {
    case "notOpen":
      return `A page asked for port ${port} of ${name}, which is not open to browsers. \`aperture__open_port\` opens it.`;
    case "closed":
      return `A page asked for port ${port} of ${name}, and nothing listens there.`;
    case "away":
      return `A page asked for port ${port} of ${name}, which cannot be reached.`;
  }
};

/** Opens browsers and pages, and works in them. */
export const makePageTools = Effect.fn("makePageTools")(function* () {
  const servers = yield* Servers;
  const browsers = yield* Browsers;
  const tabs = yield* Tabs;
  const ports = yield* Ports;
  const tunnels = yield* Tunnels;
  const ways = yield* Ways;
  const { tabSize } = yield* makeChosen();
  const http = yield* HttpClient.HttpClient;
  const { usable, chosen, working } = yield* makeKit();
  const keep = yield* makeKeeping();
  const withHttp = Effect.provideService(HttpClient.HttpClient, http);
  const knowOfMore = new Set<ThreadId>();

  const waysOf = Effect.fnUntraced(function* ({ id }: Browser) {
    const said = yield* ways.ofBrowser(id);
    return said.length === 0
      ? {}
      : {
          goesOutThrough: Object.fromEntries(
            said.map(({ site, way, name }) => [site, nameOfWay({ kind: partsOfWay(way).kind, name })]),
          ),
        };
  });
  /** Which Aperture it is on, where there are several. */
  const placeOf = Effect.fnUntraced(function* ({ serverId, projectId }: Browser) {
    const here = yield* servers.hereIn(projectId, (yield* Caller).threadId);
    const name = here.length > 1 ? here.find(({ id }) => id === serverId)?.name : undefined;
    return name === undefined ? {} : { aperture: name };
  });
  /** Whether another Aperture was named than the one it is on. */
  const isElsewhere = Effect.fnUntraced(function* ({ serverId, projectId }: Browser, name: string | undefined) {
    const here = yield* servers.hereIn(projectId, (yield* Caller).threadId);
    return name !== undefined && here.find(({ id }) => id === serverId)?.name !== name;
  });
  /** What a call tells of what pages wanted in vain meanwhile. */
  const withMissed = Effect.fnUntraced(function* <R>(
    { id }: Browser,
    calling: Effect.Effect<ToolOutput, ApertureProblem | Tool.ToolFailure, R>,
  ) {
    const at = yield* Clock.currentTimeMillis;
    const withWords = (text: string) => {
      const missed = ports.missedSince(id, at).map(wordsOf);
      const blocked = ways.blockedSince(id, at).map(({ why }) => `A page did not get what it asked for. ${why}.`);
      return cut([text, ...missed, ...blocked].join("\n"));
    };

    const output = yield* Effect.catchTag(calling, "ToolFailure", ({ message }) => Tool.failed(withWords(message)));
    return { ...output, text: withWords(output.text) };
  });
  /** The code has run by then, so a file that was not made must not hide what came of that. */
  const withPictures = Effect.fnUntraced(function* (
    output: ToolOutput,
    to: Place,
    call: Pick<Tool.ToolCall, "callId">,
  ) {
    const { images = [], text } = output;
    const kept = yield* (
      images.length === 0 ? Tool.failed("it returned no picture, as `page.screenshot()` does") : keep(images, to, call)
    ).pipe(
      Effect.catchTag("ToolFailure", ({ message }) =>
        Tool.failed(`The code ran, but nothing is in ${to.path}: ${message}\n${text}`),
      ),
    );
    return { ...output, text: `${text}\nThe pictures are in ${kept.join(", ")}` };
  });
  /** Goes on only if a page can come to where an address leads. */
  const mustLead = Effect.fnUntraced(function* (projectId: ProjectId, url: string) {
    const meant = yield* ports.meant(projectId, url);
    if (meant !== undefined && !meant.mayGo) {
      const { environment, port, isListening } = meant;
      return yield* new Tool.ToolFailure({
        message: isListening
          ? `Port ${port} of ${environment} is not open to browsers: none of your commands listens there. \`aperture__open_port\` opens it.`
          : `Nothing listens on port ${port} of ${environment}.`,
      });
    }
    return meant;
  });
  /** Reserve the tab before running code so even concurrent calls can point at their own page. */
  const tabFor = Effect.fnUntraced(function* ({ projectId }: Browser, routes: SessionRoutes, empty?: Target) {
    const size = yield* tabSize(projectId);
    if (empty === undefined) {
      return yield* openTab(routes, NEW_TAB, { size });
    }
    if (size === undefined) {
      return empty.tab;
    }
    const { tab, width, height } = empty;
    yield* sizeTab(routes, tab, { ...(width === undefined || height === undefined ? {} : { width, height }), ...size });
    return tab;
  });
  /** What an answer begins with: the tab that the code ran in, which it may have opened itself. */
  const ANSWERED_BY = /^tab: (?<tab>\d+)/;
  /** Runs code there, and looks at what tabs it leaves: each is a tab of Loft. */
  const run = Effect.fnUntraced(function* (browser: Browser, routes: SessionRoutes, input: JsonObject) {
    const look = tabs.look(browser, routes).pipe(Effect.timeout(LOOKING), Effect.ignore);
    yield* Effect.forkScoped(Effect.delay(look, EARLY));
    const output = yield* runCode(routes, input).pipe(
      Effect.ensuring(look),
      // A page that has loaded meanwhile had the agent in it too.
      Effect.ensuring(browsers.use(browser)),
    );
    const tab = ANSWERED_BY.exec(output.text)?.groups?.["tab"];
    if (tab !== undefined) {
      yield* browsers.use(browser, Number(tab), (yield* Caller).threadId);
    }
    return output;
  }, Effect.scoped);

  const openBrowser = PluginTool.make({
    name: "open_browser",
    category: "write",
    description:
      "Opens a browser that the person watches in a tab of Loft, and a page in it. It is the one that this conversation used last, or a new one if there is none. Answers its `browser` and its tabs.",
    input: Schema.Struct({
      ...Chosen,
      url: Schema.optionalKey(Schema.String.annotate({ description: "Opened in a new tab." })),
      isNew: Schema.optionalKey(
        Schema.Boolean.annotate({
          description: "Another browser, with an empty profile: only where the one there is would not do.",
        }),
      ),
      aperture: Schema.optionalKey(
        Schema.String.annotate({
          description:
            "Where to open a new one, by the name of an Aperture that is here: `work` of `aperture/work`. Without it, the main one.",
        }),
      ),
    }),
    output: Opened,
    run: ({ browser: wanted, url, isNew = false, aperture }, call) =>
      Effect.gen(function* () {
        const { projectId, threadId } = yield* Caller;
        const meant = url === undefined ? undefined : yield* mustLead(projectId, url);
        const [last] = wanted === undefined ? yield* usable({ projectId, threadId }) : [yield* chosen(wanted)];
        const isLast = last !== undefined && !isNew && !(yield* isElsewhere(last, aperture));
        const reach = isLast ? browsers.reach(last, { threadId, resume: true }) : undefined;
        const found =
          reach === undefined
            ? undefined
            : wanted === undefined
              ? yield* Effect.catchReason(reach, "ApertureProblem", "Missing", () => Effect.undefined)
              : yield* reach;
        const isGone = isLast && found === undefined;
        const browser =
          last === undefined || found === undefined ? yield* browsers.create(projectId, threadId, aperture) : last;
        linkBrowser(call, browser);
        const routes = found ?? (yield* browsers.reach(browser, { threadId, resume: true }));
        if (meant !== undefined) {
          // One that a person attached has a tunnel only from then on.
          yield* browser.isMade ? Effect.void : ports.open(meant);
          yield* tunnels.use(browser);
        } else if (url !== undefined) {
          yield* Effect.ignore(tunnels.use(browser));
        }
        // The empty tab that a new browser begins with is used up first.
        const [first] = browser === last ? [] : yield* tabs.look(browser, routes);
        const empty = first !== undefined && isBlank(first) ? first : undefined;
        yield* browsers.use(browser, empty?.tab, threadId);
        const tab = url === undefined && empty === undefined ? undefined : yield* tabFor(browser, routes, empty);
        if (tab !== undefined) {
          linkBrowser(call, browser, tab);
        }
        const opened =
          url === undefined
            ? undefined
            : yield* withMissed(
                browser,
                run(browser, routes, {
                  code: `await page.goto(${encodeText(url)}, { waitUntil: "domcontentloaded" }); return page.url();`,
                  ...(tab === undefined ? {} : { tab }),
                }),
              );
        const value = {
          ...about(browser),
          ...(isGone ? { note: `${last.label} is gone. This is a new one, without its tabs and sign-ins.` } : {}),
          ...(yield* placeOf(browser)),
          ...(yield* waysOf(browser)),
          ...(knowOfMore.has(threadId)
            ? {}
            : { said: 'In a script, `api("aperture")` finds more for it, such as recordings.' }),
          tabs: tabsOf(yield* tabs.look(browser, routes)),
        };
        if (!call.inScript) {
          knowOfMore.add(threadId);
        }
        yield* (yield* Caller).refreshTools ?? Effect.void;
        const said = [encodeAnswer(value), ...(opened === undefined ? [] : [opened.text])];
        return { value, text: cut(said.join("\n")) };
      }).pipe(withHttp, failing),
  });

  const execute = PluginTool.make({
    name: "execute",
    category: "write",
    description: [
      "Runs JavaScript that drives a browser, with a `page` as in Playwright. The person sees what it does. The code is the body of an async function: `return` a value to get it back.",
      "`page` is the `tab` given, or without one a new tab; the answer begins with `tab: <number>`, to go on there with the next call.",
      "It has goto, url, title, content, evaluate, click, fill, press, locator, getByRole/Text/Label/Placeholder, waitForSelector/URL/LoadState/Timeout, keyboard, screenshot (`return await page.screenshot()` shows it to you, and `to` puts it into a file), setViewportSize and close.",
      '`await snapshot()` is a short outline of the page with refs, and `ref("e12")` a locator for one: prefer these to guessed selectors. `state` is an object kept with the tab between calls. There is no Node, `require` or `fetch`, except in `page.evaluate`.',
    ].join(" "),
    input: Schema.Struct({
      ...Chosen,
      code: Schema.NonEmptyString,
      tab: Schema.optionalKey(Schema.Int.annotate({ description: TAB })),
      timeout: Schema.optionalKey(
        Schema.Finite.annotate({
          description: `Seconds it may take, ${DEFAULT_SECONDS} without it, ${MOST_SECONDS} at most.`,
        }),
      ),
      ...To,
    }),
    run: ({ browser: wanted, code, tab, timeout = DEFAULT_SECONDS, to }, call) =>
      Effect.gen(function* () {
        const browser = yield* chosen(wanted);
        linkBrowser(call, browser, tab);
        const calling = Effect.gen(function* () {
          const routes = yield* working(browser, tab);
          const within = tab ?? (yield* tabFor(browser, routes));
          if (tab === undefined) {
            linkBrowser(call, browser, within);
          }
          return yield* run(browser, routes, {
            code,
            tab: within,
            timeoutMs: Math.round(Math.min(Math.max(timeout, 1), MOST_SECONDS) * 1000),
          });
        });
        const output = yield* withMissed(browser, calling);
        return to === undefined ? output : yield* withPictures(output, to, call);
      }).pipe(withHttp, failing),
  });

  const screenshot = PluginTool.make({
    name: "screenshot",
    category: "read",
    description: "Shows you what a tab of a browser looks like now.",
    input: Schema.Struct({
      ...Chosen,
      tab: Schema.optionalKey(
        Schema.Int.annotate({ description: `${TAB} Without it, the one that was watched last.` }),
      ),
      ...To,
    }),
    run: ({ browser: wanted, tab, to }, call) =>
      Effect.gen(function* () {
        const browser = yield* chosen(wanted);
        linkBrowser(call, browser, tab);
        const { shown, images } = yield* shownTab(yield* working(browser, tab), tab, (number) =>
          linkBrowser(call, browser, number),
        );
        const kept = to === undefined ? {} : { file: (yield* keep(images, to, call)).join() };
        return { text: encodeAnswer({ ...shown, ...kept }), images } satisfies ToolOutput;
      }).pipe(withHttp, failing),
  });

  const listBrowsers = PluginTool.make({
    name: "list_browsers",
    category: "read",
    description:
      "Lists the browsers of this conversation, how each is, and its tabs. The person sees each tab beside the conversation.",
    input: Schema.Struct({}),
    output: Schema.Array(Listed),
    run: () =>
      Effect.gen(function* () {
        const caller = yield* Caller;
        const { projectId } = caller;
        const states = new Map((yield* browsers.states(projectId)).map(({ id, state }) => [id, state]));
        const open = (yield* tabs.ofProject(projectId)).filter(({ isOpen }) => isOpen);
        const all = yield* usable(caller);
        const value = yield* Effect.forEach(
          all,
          Effect.fnUntraced(function* (browser) {
            return Object.assign(
              { state: states.get(browser.id) ?? "unknown" },
              about(browser),
              yield* waysOf(browser),
              {
                tabs: tabsOf(open.filter(({ id }) => id === browser.id)),
              },
            );
          }),
        );
        return { value, text: cut(encodeAnswer(value)) };
      }),
  });

  return { openBrowser, execute, screenshot, listBrowsers };
});
