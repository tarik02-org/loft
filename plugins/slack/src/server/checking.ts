import type { CredentialRef } from "@loft/domain/Credential";
import { Keychain } from "@loft/plugin/server/Keychain";
import * as SlackWebApi from "@effect/chat-slack/SlackWebApi";
import { ChatError, InvalidResponse } from "effect/chat/ChatError";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Redacted from "effect/Redacted";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import { DIRECT_SCOPES, LATER_SCOPES, SCOPES, USER_SCOPES } from "../manifest.ts";
import { PLUGIN, SlackProblem } from "../Workspace.ts";
import { SlackHttp } from "./slackHttp.ts";

const Text = Schema.optionalKey(Schema.String);
const Tested = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(true),
    url: Schema.String,
    team: Schema.String,
    team_id: Schema.String,
    user: Text,
    user_id: Text,
    bot_id: Text,
    is_enterprise_install: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({ ok: Schema.Literal(false), error: Text }),
]);
const decodeTested = Schema.decodeUnknownEffect(Tested);
const decodeBot = Schema.decodeUnknownEffect(Schema.Struct({ bot: Schema.Struct({ app_id: Schema.String }) }));
const decodeOpened = Schema.decodeUnknownEffect(Schema.Struct({ url: Schema.String }));

const problem = (detail: string) => new SlackProblem({ detail });
const NO_ANSWER = "Slack did not answer. Try it again in a while.";
const UNREADABLE = "Slack sent a response that Loft can't read";

/** What Slack says of a token that it does not take, by its own names for that. */
const REFUSED: Readonly<Record<string, string>> = {
  invalid_auth: "Slack does not know this token",
  not_authed: "Slack does not know this token",
  token_revoked: "This token was taken back in Slack",
  token_expired: "This token is no longer good",
  account_inactive: "The app was taken out of this workspace, or the workspace is gone",
};

/** In words for a person, or none where Slack only did not answer. */
export const refusalOf = ({ reason }: ChatError): string | undefined => {
  const detail = reason.detail ?? "";
  return (
    REFUSED[detail] ??
    (reason._tag === "Unauthenticated" || reason._tag === "Forbidden" || reason._tag === "InvalidRequest"
      ? `Slack refuses it: ${detail}`
      : undefined)
  );
};

const readToken = Effect.fnUntraced(function* (ref: CredentialRef) {
  const { read } = yield* Keychain;
  return yield* read(ref).pipe(
    Effect.map(({ token }) => token),
    Effect.catchTag("CredentialMissing", ({ message }) => problem(message)),
  );
});

const unreadable = () =>
  new ChatError({
    platform: PLUGIN,
    op: "open",
    reason: new InvalidResponse({ detail: "unreadable_connection" }),
  });

/** What an app may do, as Slack writes it in a header. */
export const scopesIn = (header: string): ReadonlySet<string> =>
  new Set(header.split(",").map((scope) => scope.trim()));

/** Opens a connection for the socket: its address is good once. */
export const openSocket = Effect.fnUntraced(function* (token: Redacted.Redacted) {
  const api = yield* SlackWebApi.make({ botToken: token });
  const opened = yield* api.call("apps.connections.open", {}, { retry: false });
  const { url } = yield* Effect.catchTag(decodeOpened(opened), "SchemaError", unreadable);
  return url;
});

/** Whose a token is, by Slack's word, and what it may do. `what` is what people call it. */
const testToken = Effect.fnUntraced(function* (ref: CredentialRef, what: string) {
  const token = yield* readToken(ref);
  const http = yield* SlackHttp;
  const response = yield* http
    .execute(HttpClientRequest.bearerToken(HttpClientRequest.post("https://slack.com/api/auth.test"), token))
    .pipe(Effect.catchTag("HttpClientError", () => problem(NO_ANSWER)));
  const tested = yield* response.json.pipe(
    Effect.flatMap(decodeTested),
    Effect.catchTags({
      HttpClientError: () => problem(NO_ANSWER),
      SchemaError: () => problem(UNREADABLE),
    }),
  );
  if (!tested.ok) {
    const { error = "" } = tested;
    return yield* problem(`${what}: ${REFUSED[error] ?? `Slack refuses it: ${error}`}`);
  }
  if (tested.is_enterprise_install === true) {
    return yield* problem("This app is for a whole organization. Install it in one workspace.");
  }
  return { token, tested, granted: scopesIn(response.headers["x-oauth-scopes"] ?? "") };
});

/** Fails if one of these was not granted. */
const needScopes = (scopes: ReadonlyArray<string>, granted: ReadonlySet<string>) => {
  const missing = scopes.filter((scope) => !granted.has(scope));
  return missing.length === 0
    ? Effect.void
    : problem(
        `The app may not do all that it has to: ${missing.join(", ")}. Add these in Slack, and install it again.`,
      );
};

const isDirect = (scope: string) => DIRECT_SCOPES.some((one) => one === scope);

/** Whose the token of a person is, if it can do all that it has to. */
export const checkPerson = Effect.fnUntraced(function* (
  ref: CredentialRef,
  { readsDirect }: { readonly readsDirect: boolean },
) {
  const { tested, granted } = yield* testToken(ref, "User OAuth Token");
  if (tested.bot_id !== undefined || tested.user_id === undefined) {
    return yield* problem("This is the token of the bot. Yours is beside it, and begins with xoxp-.");
  }
  yield* needScopes(
    USER_SCOPES.filter((scope) => readsDirect || !isDirect(scope)),
    granted,
  );
  const { team_id: teamId, team, url, user_id: userId, user = userId } = tested;
  return { teamId, userId, team, url, person: user };
});

/** Whose the bot is, if it can do all that it has to, and what it `lacks` of what it can go on without. */
export const checkBot = Effect.fnUntraced(function* (ref: CredentialRef) {
  const { token, tested, granted } = yield* testToken(ref, "Bot token");
  const http = yield* SlackHttp;
  if (tested.bot_id === undefined) {
    return yield* problem("This is the token of a person. The one of the bot begins with xoxb-.");
  }
  yield* needScopes(SCOPES, granted);
  const api = yield* SlackWebApi.make({ botToken: token }).pipe(Effect.provideService(HttpClient.HttpClient, http));
  const { bot } = yield* api.call("bots.info", { bot: tested.bot_id }).pipe(
    Effect.flatMap(decodeBot),
    Effect.catchTags({
      ChatError: (error) => {
        const refusal = refusalOf(error);
        return problem(refusal === undefined ? NO_ANSWER : `Bot token: ${refusal}`);
      },
      SchemaError: () => problem(UNREADABLE),
    }),
  );
  const lacks = LATER_SCOPES.filter((scope) => !granted.has(scope));
  return { teamId: tested.team_id, name: tested.team, url: tested.url, appId: bot.app_id, lacks };
});

/** Whether the socket opens with a token. Of which app it is, Slack says only over the connection. */
export const checkApp = Effect.fnUntraced(function* (ref: CredentialRef) {
  const token = yield* readToken(ref);
  const http = yield* SlackHttp;
  yield* openSocket(token).pipe(
    Effect.provideService(HttpClient.HttpClient, http),
    Effect.catchTag("ChatError", (error) => {
      const { detail = "" } = error.reason;
      if (detail === "not_allowed_token_type") {
        return problem("This is no app-level token. It begins with xapp-.");
      }
      if (detail === "missing_scope") {
        return problem("The app-level token needs the scope connections:write.");
      }
      const refusal = refusalOf(error);
      return problem(refusal === undefined ? NO_ANSWER : `App-level token: ${refusal}`);
    }),
  );
});
