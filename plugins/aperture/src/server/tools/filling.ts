import { CredentialRef } from "@loft/domain/Credential";
import { Caller } from "@loft/plugin/server/Caller";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Schema from "effect/Schema";

import { Browsers } from "../Browsers.ts";
import { Filled, Filling } from "../Filling.ts";
import { Chosen, failing, linkBrowser, makeKit, WHY } from "./kit.ts";

/** Has a login of the person put into a page. All else there the agent does itself. */
export const makeFillLogin = Effect.fn("makeFillLogin")(function* () {
  const browsers = yield* Browsers;
  const http = yield* HttpClient.HttpClient;
  const filling = yield* Filling;
  const { chosen, working } = yield* makeKit();

  return PluginTool.make({
    name: "fill_login",
    category: "write",
    mayRepeat: true,
    description:
      "Fills a login of the person into the page that a tab shows now, without you seeing the password: the user name, the password and the one-time code, whichever it has fields for. It does nothing else. Open the page before, press its button yourself, and call this again where the next page asks for the password or a code. If it answers with `passkey`, press the button of the site for that within five minutes. `find_login` tells which logins there are.",
    input: Schema.Struct({
      ...Chosen,
      tab: Schema.optionalKey(Schema.Int.annotate({ description: "Without it, the one that was watched last." })),
      login: Schema.optionalKey(
        CredentialRef.annotate({ description: "As `find_login` names it, if there are several for the site." }),
      ),
      why: WHY,
    }),
    output: Schema.Struct({
      browser: Schema.String,
      tab: Schema.Int,
      login: Schema.String,
      filled: Schema.Array(Filled),
    }),
    run: ({ browser: wanted, tab, login, why }, call) =>
      Effect.gen(function* () {
        const { threadId, projectId } = yield* Caller;
        const browser = yield* chosen(wanted);
        linkBrowser(call, browser, tab);
        const routes = yield* working(browser, tab);
        const by = { threadId, projectId, callId: call.callId };
        const done = yield* filling.forAgent(by, browser, {
          routes,
          tab,
          login,
          why,
          onTab: (number) => linkBrowser(call, browser, number),
        });
        yield* browsers.use(browser, done.tab, threadId);
        return { value: { browser: browser.id, ...done } };
      }).pipe(Effect.provideService(HttpClient.HttpClient, http), failing),
  });
});
