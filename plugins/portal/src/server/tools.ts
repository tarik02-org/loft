import * as Tool from "@loft/engine/Tool";
import { Caller } from "@loft/plugin/server/Caller";
import { Environments } from "@loft/plugin/server/Environments";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import { Tools } from "@loft/plugin/server/Tools";
import * as Iso from "@loft/utils/Iso";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Audience, Lasting, OpenPortal, PortNumber } from "../Portal.ts";
import type { Portal, PortalProblem, Target } from "../Portal.ts";
import { PLUGIN } from "../topics.ts";
import { Crafts } from "./Crafts.ts";
import { Domain } from "./Domain.ts";
import { Portals } from "./Portals.ts";

const OPEN = PluginTool.makeAction({ plugin: PLUGIN, name: "open", does: "open a portal to" });

const CAN_SEE: Readonly<Record<Audience, string>> = {
  me: "Only you can see it,",
  link: "Whoever has the link can see it,",
  everybody: "Everybody on the internet can see it,",
};
/** A part of what is decided about: whoever allows a page for themselves has not allowed it for everybody. */
const SHOWN_TO: Readonly<Record<Audience, string>> = {
  me: "",
  link: " for whoever has the link",
  everybody: " for everybody",
};
const FOR: Readonly<Record<Lasting, string>> = {
  hour: "for an hour",
  day: "for a day",
  week: "for a week",
  closed: "until it is closed",
};

const Told = Schema.Struct({
  /** What it is closed by. */
  portal: Schema.String,
  name: Schema.String,
  url: Schema.String,
  leadsTo: Schema.String,
  who: Audience,
  until: Schema.NullOr(Schema.String),
});

const failing = <A, R>(effect: Effect.Effect<A, PortalProblem | Tool.ToolFailure, R>) =>
  Effect.catchTag(effect, "PortalProblem", (problem) => Effect.fail(Tool.toFailure(problem)));

export const tools = Tools.addMade(
  Effect.gen(function* () {
    const portals = yield* Portals;
    const domain = yield* Domain;
    const environments = yield* Environments;
    const crafts = yield* Crafts;

    const environmentMeant = Effect.fnUntraced(function* (name: string | undefined) {
      const { projectId, threadId } = yield* Caller;
      const { main, all } = yield* environments.ofProject(projectId, threadId);
      return (
        (name === undefined ? main : all.find((one) => one.name === name)) ??
        (yield* Tool.failed(
          `Say on which \`environment\`: ${all.map((one) => one.name).join(", ") || "this conversation has none"}`,
        ))
      );
    });
    /** The craft of a file, however much of its path is said. */
    const craftMeant = Effect.fnUntraced(function* (path: string) {
      const { projectId } = yield* Caller;
      const all = yield* Effect.flatMap(crafts.now, (pages) => pages?.ofProject(projectId) ?? Effect.succeed([]));
      const found = all.filter((one) => one.path === path || `/${one.path}`.endsWith(`/${path.replace(/^\//, "")}`));
      const exact = found.filter((one) => one.path === path);
      const [craft, ...others] = exact.length === 0 ? found : exact;
      return craft === undefined || others.length > 0
        ? yield* Tool.failed(
            craft === undefined
              ? `No craft ${path} was shown here. There are: ${all.map((one) => one.path).join(", ") || "none"}`
              : `There are several: ${[craft, ...others].map((one) => one.path).join(", ")}`,
          )
        : craft;
    });
    /** What a call is about: where it leads to, in words, and what else the person has to know. */
    const targetMeant = Effect.fnUntraced(function* ({
      port,
      craft,
      environment,
    }: {
      readonly port?: number;
      readonly craft?: string;
      readonly environment?: string;
    }): Effect.fn.Return<
      { readonly target: Target; readonly name: string; readonly title?: string },
      Tool.ToolFailure,
      Caller
    > {
      if (port !== undefined && craft === undefined) {
        const at = yield* environmentMeant(environment);
        return { target: { _tag: "Port", environmentId: at.id, port }, name: `${at.name}:${port}` };
      }
      if (craft !== undefined && port === undefined) {
        const { id, path, title } = yield* craftMeant(craft);
        return { target: { _tag: "Craft", craftId: id }, name: `craft ${path}`, title };
      }
      return yield* Tool.failed("Say a `port`, or a `craft`");
    });
    const leadsTo = Effect.fnUntraced(function* ({ projectId, target }: Pick<Portal, "projectId" | "target">) {
      if (target._tag === "Craft") {
        const craft = yield* Effect.flatMap(crafts.now, (pages) => pages?.get(target.craftId) ?? Effect.undefined);
        return `craft ${craft?.path ?? "that is not there now"}`;
      }
      const { all } = yield* environments.ofProject(projectId);
      const environment = all.find(({ id }) => id === target.environmentId)?.name ?? "an environment that is gone";
      return `${environment}:${target.port}`;
    });
    const told = Effect.fnUntraced(function* (portal: Portal) {
      const { label, name, url, audience, until } = portal;
      return {
        portal: label,
        name,
        url,
        leadsTo: yield* leadsTo(portal),
        who: audience,
        until: until === null ? null : Iso.of(until),
      };
    });
    const here = Effect.flatMap(Caller, ({ projectId }) =>
      Effect.map(portals.list, (all) => all.filter((portal) => portal.projectId === projectId)),
    );

    const open = PluginTool.make({
      name: "open",
      category: "dangerous",
      description: "Opens a portal to a port, or to a craft, and answers with its address.",
      input: Schema.Struct({
        port: Schema.optionalKey(PortNumber),
        craft: Schema.optionalKey(
          Schema.String.annotate({
            description:
              "In place of a port: the path of a craft that you have shown. Each new version is shown there too.",
          }),
        ),
        environment: Schema.optionalKey(
          Schema.String.annotate({ description: "By its name; without it, the one where your commands run." }),
        ),
        name: OpenPortal.fields.name.annotate({ description: "What the page is, in a word or two." }),
        who: Schema.optionalKey(
          Audience.annotate({
            description:
              "`me`, as without it: the person alone, signed in at Loft. `link`: whoever has the address. `everybody`: the whole internet.",
          }),
        ),
        lasts: Schema.optionalKey(
          Lasting.annotate({ description: "A day without it; `closed` is until it is closed." }),
        ),
      }),
      output: Told,
      asks: {
        action: OPEN,
        of: Effect.fnUntraced(function* ({ name, who = "me", lasts = "day", ...meant }) {
          const { name: to, title } = yield* targetMeant(meant);
          // Loft's own word, unlike the detail.
          const doubt = `${CAN_SEE[who]} ${FOR[lasts]}${title === undefined ? "" : ", with each version that is shown from now on"}.`;
          const detail = title === undefined || title === name ? name : `${name}: ${title}`;
          return [{ target: `${to}${SHOWN_TO[who]}`, detail, doubt }];
        }),
      },
      run: ({ name, who = "me", lasts = "day", ...meant }) =>
        Effect.gen(function* () {
          const { projectId } = yield* Caller;
          const { target } = yield* targetMeant(meant);
          return { value: yield* told(yield* portals.open({ projectId, target, name, audience: who, lasts })) };
        }).pipe(failing),
    });
    const list = PluginTool.make({
      name: "list",
      category: "read",
      description: "The portals of this project that are open.",
      input: Schema.Struct({}),
      output: Schema.Struct({ portals: Schema.Array(Told) }),
      run: () => Effect.map(Effect.flatMap(here, Effect.forEach(told)), (all) => ({ value: { portals: all } })),
    });
    const close = PluginTool.make({
      name: "close",
      category: "write",
      mayRepeat: true,
      description: "Closes a portal of this project.",
      input: Schema.Struct({ portal: Schema.String.annotate({ description: "As `list` has it." }) }),
      run: Effect.fnUntraced(function* ({ portal }) {
        const found = (yield* here).find(({ label }) => label === portal);
        if (found === undefined) {
          return yield* Tool.failed(`No portal ${portal} is open in this project.`);
        }
        yield* portals.close(found.id);
        return `${found.name} is closed.`;
      }),
    });

    return {
      instructions:
        "A portal leads from an address on the internet to a port of an environment, so that others see a page of your dev server, or to a craft. Open one only if the person wants it shown.",
      areUseful: domain.isThere,
      tools: [open, list, close],
    };
  }),
);
