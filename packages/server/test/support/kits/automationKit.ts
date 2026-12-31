import type { Automation, SaveAutomation } from "@loft/plugin-automation/Automation";
import { Automations, HOOK } from "@loft/plugin-automation/server/Automations";
import { automationPlugin } from "@loft/plugin-automation/server/plugin";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { Plugins } from "../../../src/plugins/Plugins.ts";
import { hastened } from "../hastened.ts";
import { lettingOut } from "../lettingOut.ts";

const app = lettingOut([automationPlugin], Automations, "automations");
/** For a server that has all plugins. */
export const automationsOut = app.plugin;
/** For one whose automations a test looks at beside its agents. */
export const WITH_AUTOMATIONS = [automationPlugin, automationsOut];
/** What the plugin has for its own parts. */
export const automating = app.services;

/** As the person makes one in the app. */
export const automate = Effect.fnUntraced(function* (input: SaveAutomation) {
  return yield* (yield* automating).create(input, null);
});

/** Requests that were turned away are counted for five seconds before that is written down. */
export const clock = hastened("5 seconds");

/** What is sent to an automation's address, and nothing of who it is from. */
export interface Sent {
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}
const MEANS: Readonly<Record<number, string>> = {
  202: "Ran",
  204: "Ignored",
  400: "Unreadable",
  401: "Unproven",
  404: "Unknown",
  429: "TooMany",
};
/** Sends it as a service does, and answers with what that is told. What comes of it later goes by the clock of the server. */
export const sendTo = Effect.fnUntraced(function* ({ hook }: Pick<Automation, "hook">, { headers, body }: Sent) {
  const { hooks } = yield* Plugins;
  const request = new Request(`http://loft.test${hook?.path ?? ""}`, { method: "POST", headers, body });
  const response = yield* hooks
    .answer(HOOK, hook?.path.split("/").at(-1) ?? "")
    .pipe(
      Effect.provideService(HttpServerRequest.HttpServerRequest, HttpServerRequest.fromWeb(request)),
      Effect.provideService(HttpServerRequest.ParsedSearchParams, {}),
      Effect.provideService(Clock.Clock, clock),
    );
  const answer = HttpServerResponse.toWeb(response);
  return { said: MEANS[answer.status] ?? `${answer.status}`, text: yield* Effect.promise(() => answer.text()) };
});
