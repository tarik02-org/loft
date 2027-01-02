import { CredentialRef } from "@loft/domain/Credential";
import { Caller } from "@loft/plugin/server/Caller";
import { Passwords } from "@loft/plugin/server/Passwords";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Schema from "effect/Schema";

import { PLUGIN } from "../../mention.ts";
import { Filling } from "../Filling.ts";
import { Chosen, failing, makeKit, WHY } from "./kit.ts";

const SIGN_UP = PluginTool.makeAction({ plugin: PLUGIN, name: "sign-up", does: "sign up at *" });
const CHANGE_PASSWORD = PluginTool.makeAction({
  plugin: PLUGIN,
  name: "change-password",
  does: "change the password of *",
});

const At = {
  ...Chosen,
  tab: Schema.optionalKey(
    Schema.Int.annotate({ description: "The one that shows the form. Without it, the one that was watched last." }),
  ),
};
const Made = Schema.Struct({ login: Schema.String.annotate({ description: "For `fill_login`" }) });

/** Makes logins and passwords that nobody sees. Into the page they come by `fill_login`. */
export const makeNewLogins = Effect.fn("makeNewLogins")(function* () {
  const passwords = yield* Passwords;
  const filling = yield* Filling;
  const http = yield* HttpClient.HttpClient;
  const { chosen, working } = yield* makeKit();

  const pageIn = Effect.fnUntraced(
    function* (wanted: string | undefined, tab: number | undefined) {
      const browser = yield* chosen(wanted);
      return yield* filling.pageAt(browser, { routes: yield* working(browser, tab), tab });
    },
    Effect.provideService(HttpClient.HttpClient, http),
  );

  const makeLogin = PluginTool.make({
    name: "make_login",
    rareFor: "accounts on sites",
    category: "dangerous",
    mayRepeat: true,
    description:
      "Makes a login for a new account of the person at the site that a tab shows, with a password that nobody sees. The person is asked first. It touches no page: put it into the form with `fill_login`, fill in all else yourself, and send it.",
    input: Schema.Struct({
      ...At,
      username: Schema.NonEmptyString.annotate({
        description: "What the person signs in with there, mostly an email address. Ask them if you do not know it.",
      }),
      isPasskey: Schema.optionalKey(
        Schema.Boolean.annotate({ description: "Where the site makes a passkey and asks for no password." }),
      ),
      why: WHY,
    }),
    output: Made,
    // Asked about once it is known whose page it is.
    asks: { action: SIGN_UP, of: () => Effect.succeed([]) },
    run: ({ browser, tab, username, isPasskey = false, why }, { callId }) =>
      Effect.gen(function* () {
        const { threadId, projectId } = yield* Caller;
        const { page, longest } = yield* pageIn(browser, tab);
        const by = { threadId, projectId, callId };
        const more = { action: SIGN_UP, tool: `${PLUGIN}/make_login` };
        return { value: { login: yield* passwords.make(by, { page, longest, username, isPasskey, why, ...more }) } };
      }).pipe(failing),
  });

  const changePassword = PluginTool.make({
    name: "change_password",
    rareFor: "accounts on sites",
    category: "dangerous",
    description:
      "Gives a login a new password that nobody sees. The person is asked first. Have the tab show the form of the site for it. It touches no page: `fill_login` puts the old one and the new one into their fields, and you send them. If the site does not take the new one, call this again with `back`.",
    input: Schema.Struct({
      ...At,
      login: Schema.optionalKey(
        CredentialRef.annotate({ description: "As `find_login` names it, if there are several for the site." }),
      ),
      back: Schema.optionalKey(
        Schema.Boolean.annotate({ description: "Has the one before be the password again, within an hour." }),
      ),
      why: WHY,
    }),
    output: Made,
    asks: { action: CHANGE_PASSWORD, of: () => Effect.succeed([]) },
    run: ({ browser, tab, login, back = false, why }, { callId }) =>
      Effect.gen(function* () {
        const { threadId, projectId } = yield* Caller;
        const { page, longest } = yield* pageIn(browser, tab);
        const by = { threadId, projectId, callId };
        const ref = login ?? (yield* filling.choose(by, page));
        const more = { action: CHANGE_PASSWORD, tool: `${PLUGIN}/change_password` };
        yield* passwords.change(by, { ref, page, longest, why, isBack: back, ...more });
        return { value: { login: ref } };
      }).pipe(failing),
  });

  return { makeLogin, changePassword };
});
