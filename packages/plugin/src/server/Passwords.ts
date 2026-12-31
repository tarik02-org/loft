import type { PluginAction } from "@loft/domain/Access";
import type { CallId } from "@loft/domain/CallId";
import type { CredentialRef } from "@loft/domain/Credential";
import type { Passkey } from "@loft/domain/Passkey";
import type { ProjectId } from "@loft/domain/Project";
import type { PagePlace } from "@loft/domain/Site";
import type { ThreadId } from "@loft/domain/Thread";
import type { ToolFailure } from "@loft/engine/Tool";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";

/** The call of an agent that wants one. */
export interface PasswordCall {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly callId: CallId;
}

/** A login that can be asked for. */
export interface LoginForPage {
  readonly ref: CredentialRef;
  /** Nothing if it cannot be opened now. */
  readonly username: string | undefined;
  /** Also of one that was made to get a passkey from its site. */
  readonly hasPasskey: boolean;
  readonly hasCode: boolean;
}

export interface LoginWanted {
  readonly ref: CredentialRef;
  /** Where it goes. The plugin has to know it for certain, not from what an agent says. */
  readonly page: PagePlace;
  /** What shows the page, for people: `Browser 1`. */
  readonly at: string;
  /** What for, in the agent's words. */
  readonly why: string;
}

export interface LoginToFill {
  readonly username: string;
  readonly password: Redacted.Redacted;
  /** The code that is good now. Ask for it when it is needed: it lasts for half a minute. */
  readonly codeNow: Effect.Effect<Redacted.Redacted | undefined, ToolFailure>;
  /** What signs in in the place of the password, where the page takes it. The password is empty if there is only this. */
  readonly passkey: Passkey | undefined;
  /** Keeps it with its new count, or one that the site has made. */
  readonly keepPasskey: (passkey: Passkey) => Effect.Effect<void, ToolFailure>;
  /** The password that the site still has, for a while after `change` made a new one. */
  readonly before: Redacted.Redacted | undefined;
}

/** What both a new account and a new password take. */
export interface NewPasswordWanted extends Omit<LoginWanted, "ref" | "at"> {
  /** What the person is asked about, and the tool that does it, by its set: `aperture/make_login`. */
  readonly action: PluginAction;
  readonly tool: string;
  /** The most characters that the site takes, if it says so. */
  readonly longest: number | null;
}

export interface NewLoginWanted extends NewPasswordWanted {
  readonly username: string;
  /** Whether the site asks for a passkey, and for no password. */
  readonly isPasskey: boolean;
}
export interface ChangeWanted extends NewPasswordWanted, Pick<LoginWanted, "ref"> {
  /** Has the one before be the password again, as the site did not take the new one. Nobody is asked about that. */
  readonly isBack: boolean;
}

/**
 * Logins for a plugin that fills them in on pages, such as in a browser. Only logins for the page's own site are here, only
 * for the thread that calls, and only as rules, its zone and the person allow. No password may stand in what the plugin
 * answers to an agent, or in what it logs.
 */
export class Passwords extends Context.Service<
  Passwords,
  {
    /** Those for the page that the thread may ask for. It fails with what to tell the agent. */
    readonly forPage: (call: PasswordCall, page: PagePlace) => Effect.Effect<ReadonlyArray<LoginForPage>, ToolFailure>;
    /**
     * One to fill in now. The person is asked, unless they have said it already, and may take long: look at the page again
     * before the password goes there. Within a call that may run again after a restart, and before it has done anything.
     */
    readonly take: (call: PasswordCall, wanted: LoginWanted) => Effect.Effect<LoginToFill, ToolFailure>;
    /**
     * For a person who fills one in themselves: those for the page in the project, the one that was used there last first,
     * and any of them, without a question.
     */
    readonly ofPerson: {
      readonly forPage: (id: ProjectId, page: PagePlace) => Effect.Effect<ReadonlyArray<LoginForPage>>;
      readonly open: (
        id: ProjectId,
        wanted: Pick<LoginWanted, "ref" | "page">,
      ) => Effect.Effect<LoginToFill, ToolFailure>;
    };
    /**
     * Makes a login for a new account at the page's site, once the person allows it. One that was made for the same and
     * never filled in is taken again. `take` has it then, without another question.
     */
    readonly make: (call: PasswordCall, wanted: NewLoginWanted) => Effect.Effect<CredentialRef, ToolFailure>;
    /** Makes a new password for a login, once the person allows it. The one before stays for a while. */
    readonly change: (call: PasswordCall, wanted: ChangeWanted) => Effect.Effect<void, ToolFailure>;
  }
>()("@loft/plugin/server/Passwords") {}
