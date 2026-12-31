/** A page or an endpoint of a service: its path under the service's address, a whole address, or what makes one. */
export type Place = string | ((address: string) => string);

/** Where the service says who is signed in. */
export interface Who {
  /** Asked with `GET`, signed in; it answers with JSON. */
  readonly at: Place;
  /** The field of the answer that has the name people know each other by there: `login`, or `data.name` further in. */
  readonly field: string;
  /** Asked where there is nothing at the first: a place may have only a part of what the service has. */
  readonly otherwise?: Who;
}

/** Where the service says what a sign-in opens. */
export interface Opened {
  /** Asked with `GET`, signed in; it answers with a list as JSON. */
  readonly at: Place;
  /** The field of each that has its address: `url`. */
  readonly field: string;
}

interface Method {
  /** Connections remember it, so it stays. */
  readonly id: string;
  readonly name: string;
  /** What a person has to know to use it, in a sentence or two. */
  readonly hint: string;
  /** Without it, connections are named by the address alone. */
  readonly who?: Who;
}

/** On a page of the service, with OAuth's authorization code. */
export interface OAuthMethod extends Method {
  readonly _tag: "OAuth";
  /**
   * The one address that all sign in at, wherever what they use is: Atlassian has one for all sites. Without it, each
   * address of the service has a page of its own.
   */
  readonly address?: string;
  readonly authorize: Place;
  readonly token: Place;
  readonly scopes: ReadonlyArray<string>;
  /** Off only for a service that refuses it. */
  readonly pkce: boolean;
  /** What the page is asked besides, such as Atlassian's `audience`. */
  readonly authorizeParams?: Readonly<Record<string, string>>;
  /**
   * For a service where a person chooses on its page what they let Loft into, and where the next sign-in may not open what
   * the one before did. One that opens nothing of that is an account of its own then, and does not take its place.
   */
  readonly opens?: Opened;
  /** Whether a refresh token counts once, and each answer has the next one. */
  readonly rotates: boolean;
  /** Who Loft is there. A person registers it by hand, and `hint` says how. */
  readonly client: {
    /** The page to register it on: a path or a whole address. */
    readonly page?: string;
    /** How the token endpoint is told the secret: in the form (`post`), or in a header (`basic`). */
    readonly secretIn: "post" | "basic";
    /** Whether the service has only clients with a secret. */
    readonly needsSecret: boolean;
  };
}

/** With a token that a person made there. Requests have it as a bearer token. */
export interface TokenMethod extends Method {
  readonly _tag: "Token";
  /** The page to make one on: a path or a whole address. */
  readonly page?: string;
}

/** With a name and a password, or a token in its place. */
export interface LoginMethod extends Method {
  readonly _tag: "Login";
  /** What the service calls the name, such as "Email address". */
  readonly username: string;
  /** The page to make a token on: a path or a whole address. */
  readonly page?: string;
}

/**
 * Something that Loft signs in to, for the keychain: it asks people, keeps and renews what they get, and
 * `Keychain` hands it out. One sign-in may open several places, such as the sites of Atlassian: the plugin
 * asks the service which, and keeps an account for each with the same credential.
 */
export interface SignInService {
  readonly id: string;
  readonly name: string;
  readonly address: string;
  /** Whether people have servers of their own of it, at other addresses. */
  readonly isElsewhere: boolean;
  /** The best one first. */
  readonly methods: ReadonlyArray<OAuthMethod | TokenMethod | LoginMethod>;
}
