import * as Tool from "@loft/engine/Tool";
import { Caller } from "@loft/plugin/server/Caller";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Browser } from "../../Browser.ts";
import { PLUGIN } from "../../mention.ts";
import { EVERYWHERE, ITSELF, nameOfWay, siteIn } from "../../Way.ts";
import type { Way, WayId } from "../../Way.ts";
import { Browsers } from "../Browsers.ts";
import { Tunnels } from "../Tunnels.ts";
import { Ways } from "../Ways.ts";
import { Chosen, failing, makeKit, WHY } from "./kit.ts";

const WAY_OUT = PluginTool.makeAction({ plugin: PLUGIN, name: "way-out", does: "send its browser out through *" });

const doubtAbout = (way: Way) =>
  way.kind === "proxy"
    ? `Whoever runs ${way.name} sees which sites the browser asks for.`
    : `Its pages reach what ${way.name} reaches, also in its own network.`;

/** Has browsers go out another way than from Aperture's own server. */
export const makeWayTools = Effect.fn("makeWayTools")(function* () {
  const browsers = yield* Browsers;
  const tunnels = yield* Tunnels;
  const ways = yield* Ways;
  const { usable, chosen } = yield* makeKit();

  /** The one that a call names; nothing for Aperture's own server. */
  const wayMeant = Effect.fnUntraced(function* (through: string) {
    if (through === ITSELF) {
      return undefined;
    }
    const { projectId } = yield* Caller;
    const all = yield* ways.offered({ _tag: "Project", id: projectId });
    const way = all.find((one) => nameOfWay(one) === through);
    if (way === undefined) {
      const names = [...all.map(nameOfWay), ITSELF].join(", ");
      return yield* new Tool.ToolFailure({
        message: `There is no way out called ${through} here. There are: ${names}`,
      });
    }
    return way.whyNot === null
      ? way
      : yield* new Tool.ToolFailure({ message: `Nothing gets through ${through} now: ${way.whyNot}` });
  });
  const sitesMeant = Effect.fnUntraced(function* (sites: ReadonlyArray<string> | undefined) {
    return yield* Effect.forEach(sites ?? [EVERYWHERE], (text) => {
      const site = text === EVERYWHERE ? text : siteIn(text);
      return site === undefined
        ? new Tool.ToolFailure({ message: `${text} is no name of a site, such as wiki.example.com or *.example.com` })
        : Effect.succeed(site);
    });
  });
  /** The browser that is meant; nothing where the conversation has none yet. */
  const browserMeant = Effect.fnUntraced(function* (wanted: string | undefined) {
    return wanted === undefined && (yield* usable(yield* Caller)).length === 0 ? undefined : yield* chosen(wanted);
  });
  /** Whether all of it is so already. */
  const isSo = Effect.fnUntraced(function* (browser: Browser | undefined, sites: ReadonlyArray<string>, way: WayId) {
    const said = browser === undefined ? [] : yield* ways.ofBrowser(browser.id);
    return sites.every((site) => said.some((one) => one.site === site && one.way === way));
  });

  const goOut = PluginTool.make({
    name: "go_out_through",
    rareFor: "sites that only another network reaches, or that have to see another address",
    category: "dangerous",
    mayRepeat: true,
    description:
      "Has the pages of a browser go out through an environment, a server or a proxy of the person, for all sites or only for some, until it is changed. Without a browser here, one is made. Pages that are open stay: load them again. It never changes `localhost` and the ports of environments.",
    input: Schema.Struct({
      ...Chosen,
      through: Schema.NonEmptyString.annotate({
        description: `\`environment/nimbus\`, \`ssh/web-1\` or \`proxy/office\`, or \`${ITSELF}\` for the usual way, from the server of the browser itself. A name that is none answers which there are.`,
      }),
      sites: Schema.optionalKey(
        Schema.NonEmptyArray(Schema.String).annotate({
          description:
            "Only these: `wiki.example.com`, or `*.example.com` for all that is below a name. All others go as before.",
        }),
      ),
      why: WHY,
    }),
    asks: {
      action: WAY_OUT,
      of: Effect.fnUntraced(function* ({ browser: wanted, through, sites, why }) {
        const way = yield* wayMeant(through);
        const about = yield* sitesMeant(sites);
        if (way === undefined || (yield* isSo(yield* browserMeant(wanted), about, way.id))) {
          return [];
        }
        return [
          {
            target: nameOfWay(way),
            detail: why,
            ...(sites === undefined ? {} : { about: `Only for ${about.join(", ")}` }),
            doubt: doubtAbout(way),
          },
        ];
      }),
    },
    run: ({ browser: wanted, through, sites }) =>
      Effect.gen(function* () {
        const { projectId, threadId } = yield* Caller;
        const way = (yield* wayMeant(through))?.id ?? null;
        const browser = (yield* browserMeant(wanted)) ?? (yield* browsers.create(projectId, threadId));
        const about = yield* sitesMeant(sites);
        yield* Effect.forEach(about, (site) => tunnels.go(browser, { site, way }), { discard: true });
        yield* Effect.ignore(tunnels.use(browser));
        const which = sites === undefined ? "All pages" : `Pages of ${about.join(", ")}`;
        return `${which} of ${browser.label} (\`browser\`: ${browser.id}) go out through ${way === null && sites !== undefined ? "what all others do" : through} now. Load again those that are open.`;
      }).pipe(failing),
  });

  return { goOut };
});
