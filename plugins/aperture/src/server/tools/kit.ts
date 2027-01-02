import * as Tool from "@loft/engine/Tool";
import { isOffText } from "@loft/domain/TurnedOff";
import { Caller } from "@loft/plugin/server/Caller";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { ApertureProblem, Browser } from "../../Browser.ts";
import { PLUGIN, mentionOf } from "../../mention.ts";
import { Browsers } from "../Browsers.ts";
import { Servers } from "../Servers.ts";
import type { Target } from "../session.ts";
import { Tunnels } from "../Tunnels.ts";

export const linkBrowser = (call: Tool.ToolCall, { id }: Browser, tab?: number) => {
  call.linkTo?.({ plugin: PLUGIN, ...mentionOf(id, tab) });
};

/** The most characters of what a tool answers. */
const LONGEST = 60_000;

export const encodeAnswer = Schema.encodeSync(Schema.fromJsonString(Schema.Json));
export const cut = (text: string) => Excerpt.counted(text, LONGEST, "ask for less at once");

export const failing = <A, R>(effect: Effect.Effect<A, ApertureProblem | Tool.ToolFailure, R>) =>
  Effect.catchTag(effect, "ApertureProblem", (problem) => Effect.fail(Tool.toFailure(problem)));

export const BROWSER =
  "Its `browser` from `open_browser` or `list_browsers`. Without it, the one that was used last here.";
export const Chosen = { browser: Schema.optionalKey(Schema.String.annotate({ description: BROWSER })) };
export const tabsOf = (targets: ReadonlyArray<Pick<Target, "tab" | "title" | "url">>) =>
  targets.map(({ tab, title, url }) => ({ tab, title, url }));

export const WHY = Schema.NonEmptyString.annotate({
  description: "For the person, who may be asked: what you need it for.",
});

/** The browsers of the conversation that an agent works in. */
export const makeKit = Effect.fn("makeKit")(function* () {
  const servers = yield* Servers;
  const browsers = yield* Browsers;
  const tunnels = yield* Tunnels;
  const turnedOff = yield* TurnedOff;

  /** Those that the conversation has, on Apertures that are there for agents now. */
  const usable = Effect.fnUntraced(function* ({
    projectId,
    threadId,
  }: Pick<Caller["Service"], "projectId" | "threadId">) {
    const allowed = new Set((yield* servers.hereIn(projectId, threadId)).map(({ id }) => id));
    return (yield* browsers.ofProject(projectId)).filter(({ serverId }) => allowed.has(serverId));
  });
  const chosen = Effect.fnUntraced(function* (wanted: string | undefined) {
    const caller = yield* Caller;
    const isMeant = ({ id }: Browser) => wanted === undefined || id === wanted;
    const found = (yield* usable(caller)).find(isMeant);
    // It had that one until now.
    const meant = found === undefined ? (yield* browsers.ofProject(caller.projectId)).find(isMeant) : undefined;
    if (meant !== undefined && (yield* turnedOff.has(meant.serverId))) {
      return yield* new Tool.ToolFailure({ message: isOffText(`The Aperture of ${meant.label}`) });
    }
    return (
      found ??
      (yield* new Tool.ToolFailure({
        message:
          wanted === undefined
            ? "This conversation has no browser yet: use `open_browser`."
            : `This conversation has no browser ${wanted}. \`list_browsers\` tells which it has.`,
      }))
    );
  });
  /** A running session, which the person is shown. */
  const working = Effect.fnUntraced(function* (browser: Browser, tab?: number) {
    const { threadId, refreshTools } = yield* Caller;
    const routes = yield* browsers.reach(browser, { threadId, resume: true, onResume: refreshTools });
    yield* browsers.use(browser, tab, threadId);
    // Most pages need none, and a page that does says so itself.
    yield* Effect.ignore(tunnels.use(browser));
    return routes;
  });

  return { usable, chosen, working };
});
