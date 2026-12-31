import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";

/** Who sends a request, as far as one can tell. For showing and for counting attempts, not for trusting. */
export interface Visitor {
  readonly address: string;
  readonly userAgent: string;
}

/** In what a request says of itself: the pin of Loft's own key, for one that came over that. `NodeSharedPort` alone sets it. */
export const OWN_TLS = "loft-own-tls";

/** Under which address people open Loft, and so which requests are its own. */
export class Site extends Context.Service<
  Site,
  {
    /** Where the app is, for links that people open. */
    readonly home: string;
    /** The same, where servers anywhere can reach it, as far as its name says: none at home, or without TLS. */
    readonly publicHome: string | null;
    /** Whether they really can: a name that looks public may lead into a private network. */
    readonly isReached: Effect.Effect<boolean>;
    /** The origin a request was sent to; none if it is not one of ours, as when a site points its name at this machine. */
    readonly originOf: (headers: Headers.Headers) => string | undefined;
    /**
     * The same for a program on another machine. Loft has one name for it, with TLS of Loft's own and without: by that the
     * program keeps what it has of this Loft.
     */
    readonly calledAt: (
      headers: Headers.Headers,
    ) => { readonly origin: string; readonly pin: string | null } | undefined;
    /** Whether it is from our own page, or from no page at all, as a script's. */
    readonly isOwn: (headers: Headers.Headers) => boolean;
    /** The origin of another host that leads here as this one does. */
    readonly besides: (host: string) => string;
    readonly visitorOf: (request: HttpServerRequest.HttpServerRequest) => Visitor;
    /** The session cookie. `__Host-` keeps other hosts of the domain from setting it. */
    readonly cookie: { readonly name: string; readonly secure: boolean };
  }
>()("@loft/server/site/Site") {}
