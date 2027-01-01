import * as Schema from "effect/Schema";

import { LevelId } from "./LevelId.ts";
import { ProjectId } from "./Project.ts";
import { ZoneId } from "./Zone.ts";

export const SessionId = Schema.String.pipe(Schema.brand("SessionId"));
export type SessionId = typeof SessionId.Type;
export const TokenId = Schema.String.pipe(Schema.brand("TokenId"));
export type TokenId = typeof TokenId.Type;
export const PasskeyId = Schema.String.pipe(Schema.brand("PasskeyId"));
export type PasskeyId = typeof PasskeyId.Type;

export const PASSWORD_LENGTH = 12;
/** Hashing takes longer for longer text, so there is an end to it. */
const Password = Schema.NonEmptyString.check(Schema.isMaxLength(1000));
const NewPassword = Password.check(Schema.isMinLength(PASSWORD_LENGTH));
const Name = Schema.NonEmptyString.check(Schema.isMaxLength(100));

/** What anyone may know: enough to show the right page. */
export const AuthStatus = Schema.Struct({
  /** `new` until a password is set. */
  state: Schema.Literals(["new", "signedOut", "signedIn"]),
  /** Whether there is a passkey for the address of this page. */
  passkeys: Schema.Boolean,
  /** When the session ends that somebody is signed in by, in milliseconds since the epoch: nothing is shown of it then. */
  until: Schema.optionalKey(Schema.Finite),
  /** It is on the person's own computer, where the desktop app signs them in by itself. */
  isOwnComputer: Schema.optionalKey(Schema.Literal(true)),
  /** For who is signed in: nobody has set a password yet. */
  hasNoPassword: Schema.optionalKey(Schema.Literal(true)),
});
export type AuthStatus = typeof AuthStatus.Type;

export const SetUp = Schema.Struct({ secret: Schema.String, password: NewPassword });
export type SetUp = typeof SetUp.Type;

/** What only somebody has who can write the files of this Loft: `ownSignIn.ts` of the server. */
export const SignInHere = Schema.Struct({ secret: Schema.String.check(Schema.isMaxLength(100)) });
export type SignInHere = typeof SignInHere.Type;

export const SignIn = Schema.Struct({ password: Password });
export type SignIn = typeof SignIn.Type;

/** An app that is no page signs in, on the device that it names, such as `Kim's phone`. */
export const SignInApp = Schema.Struct({ ...SignIn.fields, device: Name });
export type SignInApp = typeof SignInApp.Type;

/** What it goes on with: it is told this once, belongs in the keychain of its system, and goes with each request. */
export const AppSession = Schema.Struct({ secret: Schema.String, expiresAt: Schema.Finite });
export type AppSession = typeof AppSession.Type;
/** As `Authorization` has it. A page gets none, and one that comes from a page does not count. */
export const APP_SCHEME = "LoftApp";

export const ChangePassword = Schema.Struct({ current: Password, next: NewPassword });
export type ChangePassword = typeof ChangePassword.Type;

/** The first one, where the person got in without any. */
export const SetPassword = Schema.Struct({ next: NewPassword });
export type SetPassword = typeof SetPassword.Type;

/** A browser or an app that is signed in. Times are in milliseconds since the epoch. */
export const Session = Schema.Struct({
  id: SessionId,
  /** Whether it is the one that asks. */
  current: Schema.Boolean,
  address: Schema.String,
  /** As the browser says it. */
  userAgent: Schema.String,
  /** What an app calls the device that it is on; none for a browser. */
  device: Schema.NullOr(Schema.String),
  createdAt: Schema.Finite,
  /** To the minute. */
  seenAt: Schema.Finite,
  expiresAt: Schema.Finite,
});
export type Session = typeof Session.Type;

/** Places that an access from outside may do something in. */
export const Reach = Schema.Union([
  Schema.TaggedStruct("Everywhere", {}),
  /** These with all that is inside them, also what gets there later. */
  Schema.TaggedStruct("Projects", { projectIds: Schema.Array(ProjectId) }),
  /** What is in these zones, and in none: as for an agent there. */
  Schema.TaggedStruct("Zones", { zoneIds: Schema.Array(ZoneId) }),
]);
export type Reach = typeof Reach.Type;

/** That a level holds in some places. */
export const Grant = Schema.Struct({ level: LevelId, reach: Reach });
export type Grant = typeof Grant.Type;

/**
 * What an access from outside is for: where it reaches, and how far it goes there. For a project the nearest place
 * counts, as `grants.ts` has it. What is in none looks to it as if it were not there. Whatever it says, it answers no requests, changes no settings, makes no accesses
 * and does not sign in: the server's `openRequests.ts` names all that it can ask for. What agents do for it is in
 * `docs/internals/access.md`.
 */
export const Limits = Schema.Array(Grant);
export type Limits = typeof Limits.Type;

/** What a script signs in with, or a program outside. */
export const ApiToken = Schema.Struct({
  id: TokenId,
  name: Schema.String,
  /** Without them it does all that a person can, but to change how to sign in. */
  limits: Schema.NullOr(Limits),
  /** Where it went, if a program got it by asking; none for one that the person took themselves. */
  leadsTo: Schema.NullOr(Schema.String),
  createdAt: Schema.Finite,
  usedAt: Schema.NullOr(Schema.Finite),
  expiresAt: Schema.NullOr(Schema.Finite),
});
export type ApiToken = typeof ApiToken.Type;

const isNowhere = ({ reach }: Grant) =>
  (reach._tag === "Projects" && reach.projectIds.length === 0) ||
  (reach._tag === "Zones" && reach.zoneIds.length === 0);
/** As somebody has chosen them. */
const ChosenLimits = Limits.check(
  Schema.makeFilter((limits) => (limits.length > 0 && !limits.some(isNowhere)) || "Say what it reaches"),
);

export const CreateToken = Schema.Struct({
  name: Name,
  /** Has to be said, so that nobody gets a token for everything who only forgot them. */
  limits: Schema.NullOr(ChosenLimits),
  /** Days until it ends; it does not without them. */
  days: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3650 }))),
});
export type CreateToken = typeof CreateToken.Type;

/** They count from its next request on, and for what agents do for it from then on. */
export const ChangeLimits = Schema.Struct({ limits: ChosenLimits });
export type ChangeLimits = typeof ChangeLimits.Type;

/** What a program outside that wants to sign in says of itself, and where the answer goes. */
export const AskingProgram = Schema.Struct({
  /** Anybody can call themselves so. It is cut, and has nothing that is not seen or that ends a quotation. */
  name: Schema.String,
  /** The address that the browser goes back to, which gets the access. */
  leadsTo: Schema.String,
  /** Whether it asks for what only the program `loft` can use, on the computer that the browser is on. */
  isOwn: Schema.Boolean,
});
export type AskingProgram = typeof AskingProgram.Type;

/** What came behind the `?` of the address that the program has opened. */
const Query = Schema.String.check(Schema.isMaxLength(20_000));
export const LookAtProgram = Schema.Struct({ query: Query });

/** A person agrees: the access that the program gets. */
export const GiveAccess = Schema.Struct({
  query: Query,
  name: Name,
  /** None for the program `loft`, which reaches all that the person does. */
  limits: Schema.NullOr(ChosenLimits),
  days: CreateToken.fields.days,
});
export type GiveAccess = typeof GiveAccess.Type;

/** The program `loft` on a computer without a browser, which waits until somebody has let it in. */
export const WaitingProgram = Schema.Struct({
  /** The program shows the same one. */
  code: Schema.String,
  /** Anybody can call themselves so. */
  name: Schema.String,
});
export type WaitingProgram = typeof WaitingProgram.Type;
const byCode = { code: Schema.String.check(Schema.isMaxLength(20)) };
export const LetIn = Schema.Struct({ ...byCode, name: Name });
export type LetIn = typeof LetIn.Type;
export const Refuse = Schema.Struct(byCode);

/** The secret is told this once: the server keeps only its hash. */
export const CreatedToken = Schema.Struct({ token: ApiToken, secret: Schema.String });
export type CreatedToken = typeof CreatedToken.Type;

export const Passkey = Schema.Struct({
  id: PasskeyId,
  /** Its id as the authenticator made it, by which that finds the ones it has already. */
  credential: Schema.String,
  name: Schema.String,
  /** The host it is for: a browser offers it nowhere else. */
  host: Schema.String,
  createdAt: Schema.Finite,
  usedAt: Schema.NullOr(Schema.Finite),
});
export type Passkey = typeof Passkey.Type;

/** What an authenticator signs, so that its answer counts once and only here. */
export const Challenge = Schema.Struct({ challenge: Schema.String, host: Schema.String });
export type Challenge = typeof Challenge.Type;

const answered = {
  id: Schema.String,
  rawId: Schema.String,
  type: Schema.Literal("public-key"),
  clientExtensionResults: Schema.Struct({}),
};

/** The answer of `navigator.credentials.create`, in WebAuthn's JSON form. */
export const NewPasskey = Schema.Struct({
  name: Name,
  credential: Schema.Struct({
    ...answered,
    response: Schema.Struct({ clientDataJSON: Schema.String, attestationObject: Schema.String }),
  }),
});
export type NewPasskey = typeof NewPasskey.Type;

/** The answer of `navigator.credentials.get`, in WebAuthn's JSON form. */
export const PasskeyAnswer = Schema.Struct({
  ...answered,
  response: Schema.Struct({
    clientDataJSON: Schema.String,
    authenticatorData: Schema.String,
    signature: Schema.String,
  }),
});
export type PasskeyAnswer = typeof PasskeyAnswer.Type;

/** That it is the person themselves who asks now, and not whoever sits at a browser that is signed in. */
export const Proof = Schema.Union([
  Schema.TaggedStruct("Password", { password: Password }),
  Schema.TaggedStruct("Passkey", { answer: PasskeyAnswer }),
]);
export type Proof = typeof Proof.Type;

/** That the person has shown just now that it is them, for one thing alone. Only the page that they did it on has it. */
export const Pass = Schema.TaggedStruct("Pass", { pass: Schema.String.check(Schema.isMaxLength(200)) });
export type Pass = typeof Pass.Type;

const REFUSALS = {
  Password: "This is not the password",
  NoPassword: "There's no password yet. Set one in Settings → Sign-in",
  HasPassword: "There's a password already",
  Here: "Loft couldn't sign you in on this computer. Try again",
  Passkey: "This passkey was not accepted",
  Pass: "Confirm again that it's you",
  SetupLink: "This link was used, has expired, or a newer one has replaced it",
} as const;

/** Not 401, which says that a session is over. */
export class SignInRefused extends Schema.TaggedError<SignInRefused>()(
  "SignInRefused",
  { reason: Schema.Literals(["Password", "NoPassword", "HasPassword", "Here", "Passkey", "Pass", "SetupLink"]) },
  { httpApiStatus: 403 },
) {
  override get message(): string {
    return REFUSALS[this.reason];
  }
}

export class TooManyAttempts extends Schema.TaggedError<TooManyAttempts>()(
  "TooManyAttempts",
  { seconds: Schema.Finite },
  { httpApiStatus: 429 },
) {
  override get message(): string {
    return `Too many attempts. Try again in ${this.seconds} seconds`;
  }
}
