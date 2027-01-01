import { addressOf } from "@loft/domain/Connection";
import { CredentialRef } from "@loft/domain/Credential";
import { ProjectId } from "@loft/domain/Project";
import * as Plural from "@loft/utils/Plural";
import { taggedReason } from "@loft/utils/Reason";
import * as Schema from "effect/Schema";

/** What the keychain knows Aperture as. */
export const SERVICE = "aperture";

export const ServerId = Schema.String.pipe(Schema.brand("ServerId"));
export type ServerId = typeof ServerId.Type;

/** An Aperture that Loft has browsers on. */
export const Server = Schema.Struct({
  id: ServerId,
  /** What settings and agents call it: `aperture/work`. */
  name: Schema.String,
  /** Without a slash at the end. */
  address: Schema.String,
  /** An API token there. */
  credential: CredentialRef,
  /** Whose token it is, as Aperture calls them. */
  account: Schema.String,
  /** The workspace at Aperture that sessions are made in; the account's own without it. */
  place: Schema.NullOr(Schema.String),
});
export type Server = typeof Server.Type;

export const AddServer = Schema.Struct({
  /** As somebody has written it: it is kept as `addressOf` has it. */
  address: Schema.String.check(
    Schema.makeFilter((text: string) => addressOf(text) !== undefined, {
      message: "This is not the address of a service",
    }),
  ),
  credential: CredentialRef,
  /** The workspace at Aperture by its name. */
  place: Schema.NullOr(Schema.NonEmptyString),
});
export type AddServer = typeof AddServer.Type;

export const BrowserId = Schema.String.pipe(Schema.brand("BrowserId"));
export type BrowserId = typeof BrowserId.Type;

/** A session at Aperture that a project works with. */
export const Browser = Schema.Struct({
  id: BrowserId,
  serverId: ServerId,
  projectId: ProjectId,
  /** As Aperture knows it. */
  sessionId: Schema.String,
  label: Schema.String,
  /** Whether Loft made it. Others were attached by a person. */
  isMade: Schema.Boolean,
  /** Whether it is deleted with the project. */
  goes: Schema.Boolean,
});
export type Browser = typeof Browser.Type;

/** One tab of a browser, as it was seen last. No other tab of its session ever gets its number, also not after a sleep. */
export const TabRef = Schema.Struct({ id: BrowserId, tab: Schema.Int });
export type TabRef = typeof TabRef.Type;

export const BrowserTab = Schema.Struct({
  ...TabRef.fields,
  title: Schema.String,
  url: Schema.String,
  /** Those that were closed are known for a while, to be opened again. */
  isOpen: Schema.Boolean,
});
export type BrowserTab = typeof BrowserTab.Type;

/** What a new tab shows, before anybody went anywhere with it. */
export const NEW_TAB = "chrome://newtab/";
export const isBlank = ({ url }: Pick<BrowserTab, "url">): boolean => ["", "about:blank", NEW_TAB].includes(url);

/** The only addresses that Loft opens by itself: others, such as `file:`, reach into the browser's own machine. */
export const WebAddress = Schema.String.check(Schema.isPattern(/^https?:\/\/[^\s/]\S*$/i));

/** What pages of one site share their icon by. */
export const siteOf = (url: string): string | undefined => (/^https?:/i.test(url) ? URL.parse(url)?.origin : undefined);

export const OpenTab = Schema.Struct({
  /** Of this request: asked for again, as after a reload, it is the same tab. */
  key: Schema.String,
  projectId: ProjectId,
  /** Without one it is the browser that was used last there, or a new one if there is none. */
  browserId: Schema.NullOr(BrowserId),
  url: Schema.NullOr(WebAddress),
  /** The person has a phone in their hand, so its page is asked for as by one. */
  isOnPhone: Schema.optionalKey(Schema.Boolean),
});
export type OpenTab = typeof OpenTab.Type;

/** A page's own icon, which its browser fetched: the site is told nothing of who looks here. */
export const TabIcon = Schema.Struct({ type: Schema.String, bytes: Schema.Uint8ArrayFromBase64 });
export type TabIcon = typeof TabIcon.Type;

/** What an agent begins to use, and the tab, as far as that is known. */
export const Use = Schema.Struct({ browser: Browser, tab: Schema.NullOr(Schema.Int) });
export type Use = typeof Use.Type;

/** How a session is, in few words: `asleep` is one that sat unused, and wakes when it is looked at. */
export const BrowserState = Schema.Literals(["running", "starting", "asleep", "suspended", "failed", "gone"]);
export type BrowserState = typeof BrowserState.Type;

/** A session at Aperture that this project does not have. */
export const Attachable = Schema.Struct({
  serverId: ServerId,
  sessionId: Schema.String,
  label: Schema.String,
  state: BrowserState,
});
export type Attachable = typeof Attachable.Type;

/** One at an Aperture, or one tab of it, whether or not a project has it. */
export const OfSession = Schema.Struct({
  serverId: ServerId,
  sessionId: Schema.String,
  tab: Schema.optionalKey(Schema.Int),
});
export type OfSession = typeof OfSession.Type;

export const Attach = Schema.Struct({
  projectId: ProjectId,
  serverId: ServerId,
  sessionId: Schema.String,
  /** Whether it is deleted with the project. */
  goes: Schema.Boolean,
});
export type Attach = typeof Attach.Type;

/** What lets a page show one session for a while. */
export const Admission = Schema.Struct({
  /** Where the session's own routes are. */
  url: Schema.String,
  ticket: Schema.String,
  /** For how many milliseconds from now it lets somebody in: the page's clock may be another. */
  goodFor: Schema.Finite,
});
export type Admission = typeof Admission.Type;

/** Who sees a session at Aperture, with all that it shows. */
export const SeenBy = Schema.Struct({
  /** The workspace whose members do. */
  place: Schema.NullOr(Schema.String),
  /** How many links to it are good now. */
  links: Schema.Int,
});
export type SeenBy = typeof SeenBy.Type;
/** The same in words, if anybody does. */
export const whoSees = ({ place, links }: SeenBy): string | undefined => {
  const who = [
    ...(place === null ? [] : [`members of the workspace ${place} at Aperture`]),
    ...(links === 0 ? [] : [`whoever has ${links === 1 ? "the link" : `one of ${Plural.count(links, "link")}`} to it`]),
  ];
  return who.length === 0 ? undefined : who.join(", and ");
};

/** A login of the keychain for the page of a tab. */
export const LoginHere = Schema.Struct({
  ref: CredentialRef,
  /** Nothing if it cannot be opened now. */
  username: Schema.NullOr(Schema.String),
  hasPasskey: Schema.Boolean,
  /** Whether it has codes that change, as from an authenticator app. */
  hasCode: Schema.Boolean,
});
export type LoginHere = typeof LoginHere.Type;

export const Shot = Schema.Struct({
  /** A PNG. */
  image: Schema.Uint8ArrayFromBase64,
  title: Schema.String,
  url: Schema.String,
});
export type Shot = typeof Shot.Type;

/** What Aperture answered instead. */
export class ApertureProblem extends Schema.TaggedError<ApertureProblem>()("ApertureProblem", {
  reason: Schema.Union([
    /** The token is not good any more, or was never. */
    taggedReason("SignIn"),
    /** It may not do that. */
    taggedReason("Forbidden"),
    taggedReason("Missing"),
    /** Somebody suspended the session, and it stays so until somebody resumes it. */
    taggedReason("Suspended"),
    /** What was asked for cannot be done. */
    taggedReason("Refused"),
    taggedReason("Unavailable"),
  ]),
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}
