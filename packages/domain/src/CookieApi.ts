import * as Schema from "effect/Schema";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";

import * as Auth from "./Auth.ts";
import { FinishedSignIn, FinishSignIn, StartedSignIn, StartSignIn } from "./Connection.ts";
import { CredentialRef } from "./Credential.ts";
import { CardId } from "./CredentialCard.ts";
import { NotFound, Rejected } from "./error.ts";
import * as Mcp from "./McpServer.ts";

/**
 * Signing in, and what one can sign in with. Those that answer without credentials are named in the server's
 * `openRoutes.ts`; the others need a session, and no API token will do.
 */
const AuthGroup = HttpApiGroup.make("auth")
  .add(HttpApiEndpoint.get("status", "/auth", { success: Auth.AuthStatus }))
  .add(
    // With the secret of a setup link.
    HttpApiEndpoint.post("setUp", "/auth/setup", { payload: Auth.SetUp, error: Auth.SignInRefused }),
  )
  .add(
    HttpApiEndpoint.post("signIn", "/auth/sign-in", {
      payload: Auth.SignIn,
      error: [Auth.SignInRefused, Auth.TooManyAttempts],
    }),
  )
  .add(
    // Answers with the session and sets no cookie. It is there for apps, and refuses every page.
    HttpApiEndpoint.post("signInApp", "/auth/sign-in/app", {
      payload: Auth.SignInApp,
      success: Auth.AppSession,
      error: [Auth.SignInRefused, Auth.TooManyAttempts],
    }),
  )
  .add(
    HttpApiEndpoint.post("signInHere", "/auth/sign-in/here", { payload: Auth.SignInHere, error: Auth.SignInRefused }),
  )
  .add(HttpApiEndpoint.post("challenge", "/auth/challenge", { success: Auth.Challenge }))
  .add(
    HttpApiEndpoint.post("signInWithPasskey", "/auth/sign-in/passkey", {
      payload: Auth.PasskeyAnswer,
      error: Auth.SignInRefused,
    }),
  )
  .add(HttpApiEndpoint.post("signOut", "/auth/sign-out"))
  .add(
    // Ends all other sessions.
    HttpApiEndpoint.put("changePassword", "/auth/password", {
      payload: Auth.ChangePassword,
      error: [Auth.SignInRefused, Auth.TooManyAttempts],
    }),
  )
  .add(HttpApiEndpoint.post("setPassword", "/auth/password", { payload: Auth.SetPassword, error: Auth.SignInRefused }))
  .add(HttpApiEndpoint.get("sessions", "/auth/sessions", { success: Schema.Array(Auth.Session) }))
  .add(HttpApiEndpoint.delete("endOtherSessions", "/auth/sessions"))
  .add(HttpApiEndpoint.delete("endSession", "/auth/sessions/:sessionId", { params: { sessionId: Auth.SessionId } }))
  .add(HttpApiEndpoint.get("passkeys", "/auth/passkeys", { success: Schema.Array(Auth.Passkey) }))
  .add(HttpApiEndpoint.post("addPasskey", "/auth/passkeys", { payload: Auth.NewPasskey, error: Auth.SignInRefused }))
  .add(HttpApiEndpoint.delete("removePasskey", "/auth/passkeys/:passkeyId", { params: { passkeyId: Auth.PasskeyId } }))
  .add(HttpApiEndpoint.get("tokens", "/auth/tokens", { success: Schema.Array(Auth.ApiToken) }))
  .add(
    HttpApiEndpoint.post("createToken", "/auth/tokens", {
      payload: Auth.CreateToken,
      success: Auth.CreatedToken,
      error: Rejected,
    }),
  )
  .add(
    HttpApiEndpoint.put("changeLimits", "/auth/tokens/:tokenId/limits", {
      params: { tokenId: Auth.TokenId },
      payload: Auth.ChangeLimits,
      error: Rejected,
    }),
  )
  .add(HttpApiEndpoint.delete("removeToken", "/auth/tokens/:tokenId", { params: { tokenId: Auth.TokenId } }));

/** For the page on which a person lets a program in. `agree` answers with where the browser goes back to. */
const ProgramsGroup = HttpApiGroup.make("programs")
  .add(
    HttpApiEndpoint.post("look", "/auth/programs/look", {
      payload: Auth.LookAtProgram,
      success: Auth.AskingProgram,
      error: Rejected,
    }),
  )
  .add(
    HttpApiEndpoint.post("agree", "/auth/programs/agree", {
      payload: Auth.GiveAccess,
      success: Schema.String,
      error: Rejected,
    }),
  )
  // Those that have no browser to open a page in.
  .add(HttpApiEndpoint.get("waiting", "/auth/programs/waiting", { success: Schema.Array(Auth.WaitingProgram) }))
  .add(HttpApiEndpoint.post("letIn", "/auth/programs/let-in", { payload: Auth.LetIn, error: Rejected }))
  .add(HttpApiEndpoint.post("refuse", "/auth/programs/refuse", { payload: Auth.Refuse }));

/** Each answers with the page to open, and sets a cookie that tells this browser when it comes back. */
const SignInsGroup = HttpApiGroup.make("signIns")
  .add(
    HttpApiEndpoint.post("service", "/connections/sign-in", {
      payload: StartSignIn,
      success: StartedSignIn,
      error: [NotFound, Rejected],
    }),
  )
  .add(
    HttpApiEndpoint.post("mcpServer", "/mcp/servers/:name/sign-in", {
      params: { name: Mcp.McpServerName },
      payload: Mcp.StartMcpSignIn,
      success: Schema.String,
      error: [NotFound, Rejected, Mcp.McpClientNeeded],
    }),
  )
  .add(
    // For who has the app open still. A browser that was led away comes back by `CALLBACKS`.
    HttpApiEndpoint.post("finish", "/connections/sign-in/finish", { payload: FinishSignIn, success: FinishedSignIn }),
  );

/** Values that leave the keychain for the person's own eyes and hand. Below `/auth`, where no API token gets. */
const KeychainGroup = HttpApiGroup.make("keychain").add(
  HttpApiEndpoint.post("takeOut", "/auth/credential-value", {
    payload: Schema.Struct({
      ref: CredentialRef,
      /** `previous` is the password from before the last change, and `code` the one-time code of now. */
      what: Schema.Literals(["value", "previous", "code"]),
      /** The card that it is on. Then it is only the one that was shown there, and a pass will do. */
      card: Schema.optionalKey(CardId),
      proof: Schema.Union([...Auth.Proof.members, Auth.Pass]),
    }),
    success: Schema.Struct({
      value: Schema.String,
      /** Of a code: for how many milliseconds it is good. */
      lasts: Schema.optionalKey(Schema.Finite),
      /** For the others on the card, without another proof, for so many milliseconds. */
      pass: Schema.optionalKey(Schema.Struct({ pass: Schema.String, lasts: Schema.Finite })),
    }),
    error: [Auth.SignInRefused, Auth.TooManyAttempts, NotFound, Rejected],
  }),
);

/** Below `/auth`, where no API token gets. Whoever turns it on shows once more that it is them. */
const DeveloperModeGroup = HttpApiGroup.make("developerMode")
  .add(
    HttpApiEndpoint.put("turnOn", "/auth/developer-mode", {
      payload: Schema.Struct({ proof: Auth.Proof }),
      error: [Auth.SignInRefused, Auth.TooManyAttempts],
    }),
  )
  .add(HttpApiEndpoint.delete("turnOff", "/auth/developer-mode"));

/**
 * What needs an answer with a cookie, which a WebSocket cannot give, and what belongs to it, or needs the person themselves.
 * Everything else is in `LoftRpcs`.
 */
export const CookieApi = HttpApi.make("cookies")
  .add(AuthGroup)
  .add(ProgramsGroup)
  .add(SignInsGroup)
  .add(KeychainGroup)
  .add(DeveloperModeGroup)
  .prefix("/api");
