import * as Tool from "@loft/engine/Tool";
import { Caller } from "@loft/plugin/server/Caller";
import { Environments } from "@loft/plugin/server/Environments";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Browser } from "../../Browser.ts";
import { PLUGIN } from "../../mention.ts";
import { isNobodys, isOwnName, PortNumber, readAddress } from "../../Port.ts";
import { Browsers } from "../Browsers.ts";
import { Ports } from "../Ports.ts";
import type { Meant } from "../Ports.ts";
import { nameAt } from "../routing.ts";
import { Tunnels } from "../Tunnels.ts";
import { failing, WHY } from "./kit.ts";

const OnPort = {
  port: PortNumber,
  environment: Schema.optionalKey(
    Schema.String.annotate({ description: "By its name; without it, the one where your commands run." }),
  ),
};
const OPEN_PORT = PluginTool.makeAction({
  plugin: PLUGIN,
  name: "open-port",
  does: "open * to its browsers",
});
const USE_ADDRESS = PluginTool.makeAction({
  plugin: PLUGIN,
  name: "use-address",
  does: "put a port in the place of *",
});

/** What goes to a port with the name of a site. */
const doubtAbout = (name: string, { environment, port }: Meant, attached: ReadonlyArray<Browser>): string =>
  [
    `Port ${port} of ${environment} gets the cookies that the browsers of this conversation have for ${name}.`,
    ...(attached.length === 0
      ? []
      : [
          `You attached ${attached.map(({ label }) => `“${label}”`).join(", ")}: if you are signed in to ${name} there, that sign-in goes to ${environment} too.`,
        ]),
  ].join(" ");

/** Lets browsers reach ports of environments, also under other names. */
export const makePortTools = Effect.fn("makePortTools")(function* () {
  const browsers = yield* Browsers;
  const ports = yield* Ports;
  const tunnels = yield* Tunnels;
  const environments = yield* Environments;

  /** The port that a call names, on the environment that it names or that is meant without one. */
  const portMeant = Effect.fnUntraced(function* (port: number, environment: string | undefined) {
    const { projectId, threadId } = yield* Caller;
    const { main, all } = yield* environments.ofProject(projectId, threadId);
    const at = environment === undefined ? main : all.find(({ name }) => name === environment);
    if (at === undefined) {
      return yield* new Tool.ToolFailure({
        message: `Say on which \`environment\`: ${all.map(({ name }) => name).join(", ") || "this conversation has none"}`,
      });
    }
    const meant = yield* Effect.catchTag(
      ports.meant(projectId, `http://${nameAt(at.name)}:${port}/`),
      "ApertureProblem",
      ({ message }) => new Tool.ToolFailure({ message }),
    );
    return meant ?? (yield* new Tool.ToolFailure({ message: `${port} is no port` }));
  });
  const openPort = PluginTool.make({
    name: "open_port",
    rareFor: "pages of your own servers",
    category: "dangerous",
    mayRepeat: true,
    description:
      "Lets the browsers of this conversation reach a port of an environment that none of your commands listens on. Those of your commands are open already.",
    input: Schema.Struct({ ...OnPort, why: WHY }),
    asks: {
      action: OPEN_PORT,
      of: Effect.fnUntraced(function* ({ port, environment, why }) {
        const meant = yield* portMeant(port, environment);
        if (!meant.mayGo && !meant.isListening) {
          return yield* new Tool.ToolFailure({ message: `Nothing listens on port ${port} of ${meant.environment}.` });
        }
        return meant.mayGo ? [] : [{ target: `${meant.environment}:${port}`, detail: why }];
      }),
    },
    run: ({ port, environment }) =>
      Effect.gen(function* () {
        const meant = yield* portMeant(port, environment);
        yield* ports.open(meant);
        yield* tunnels.refresh(meant.projectId);
        return `Open as http://${nameAt(meant.environment)}:${port}`;
      }).pipe(failing),
  });

  const useAddress = PluginTool.make({
    name: "use_address",
    rareFor: "pages of your own servers",
    category: "dangerous",
    mayRepeat: true,
    description:
      "Has an address lead to a port of an environment, in the browsers of this conversation alone: a page runs under its real name there, also over HTTPS, which the browser's side answers for a server that speaks only HTTP. A dev server may refuse names that it does not know, such as Vite without `allowedHosts`.",
    input: Schema.Struct({
      address: Schema.NonEmptyString.annotate({
        description: "`https://app.example.com`, `app.test:8080`, or `*.app.example.com` for all that is below a name",
      }),
      ...OnPort,
      why: WHY,
      ends: Schema.optionalKey(
        Schema.Boolean.annotate({ description: "The address leads to its real site again, and nothing is asked." }),
      ),
    }),
    asks: {
      action: USE_ADDRESS,
      of: Effect.fnUntraced(function* ({ address, port, environment, why, ends = false }) {
        if (ends) {
          return [];
        }
        const parts = readAddress(address);
        if (parts === undefined || isOwnName(parts.name)) {
          return yield* new Tool.ToolFailure({
            message:
              parts === undefined
                ? `${address} is no address of a site`
                : "Environments have the names that end with localhost already",
          });
        }
        const meant = yield* portMeant(port, environment);
        if (!meant.mayGo) {
          return yield* new Tool.ToolFailure({
            message: meant.isListening
              ? `Port ${port} of ${meant.environment} is not open to browsers yet: \`aperture__open_port\` first.`
              : `Nothing listens on port ${port} of ${meant.environment}.`,
          });
        }
        const attached = (yield* browsers.ofProject(meant.projectId)).filter(({ isMade }) => !isMade);
        return [
          {
            category: isNobodys(parts.name) ? "write" : "dangerous",
            target: parts.name,
            detail: why,
            doubt: doubtAbout(parts.name, meant, attached),
          },
        ];
      }),
    },
    run: ({ address, port, environment, ends = false }) =>
      Effect.gen(function* () {
        const { projectId } = yield* Caller;
        if (ends) {
          yield* ports.unlead({ projectId, address });
          yield* tunnels.refresh(projectId);
          return `${address} is its real site again`;
        }
        const meant = yield* portMeant(port, environment);
        yield* ports.lead({ ...meant, address });
        yield* tunnels.refresh(projectId);
        return `${address} leads to port ${port} of ${meant.environment} now, in the browsers of this conversation`;
      }).pipe(failing),
  });

  return { openPort, useAddress };
});
