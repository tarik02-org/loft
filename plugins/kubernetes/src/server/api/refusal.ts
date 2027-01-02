import * as Excerpt from "@loft/utils/Excerpt";
import type { KubernetesOpError } from "@distilled.cloud/kubernetes/Protocol";
import { taggedReason } from "@loft/utils/Reason";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as HttpClientError from "effect/http/HttpClientError";

import { statusIn } from "./status.ts";
import type { Status } from "./status.ts";

/** Of what a cluster says, whose answer may be anything. */
const LONGEST = 1500;

/** Why a cluster did not do something. */
export class ClusterRefusal extends Schema.TaggedError<ClusterRefusal>()("ClusterRefusal", {
  reason: Schema.Union([
    taggedReason("Unreachable"),
    taggedReason("Certificate"),
    taggedReason("SignIn"),
    taggedReason("Forbidden"),
    taggedReason("Missing"),
    /** Somebody else has changed it, or has a say in a field. Nothing was done. */
    taggedReason("Conflict"),
    /** What was asked about is too long ago: a list has to begin anew. */
    taggedReason("Expired"),
    taggedReason("Invalid"),
    /** A change was sent, and no answer says whether it was made. */
    taggedReason("Unclear"),
    taggedReason("Other"),
  ]),
  /** For agents and people, without anything of the token. */
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}
export type RefusalReason = ClusterRefusal["reason"]["_tag"];

export const refusal = (reason: RefusalReason, detail: string): ClusterRefusal =>
  new ClusterRefusal({ reason: { _tag: reason }, detail });

/** Whether the cluster itself can't be used, whatever is asked of it. */
export const isOfCluster = ({ reason: { _tag } }: ClusterRefusal): boolean =>
  _tag === "Unreachable" || _tag === "Certificate" || _tag === "SignIn";

/** Whether no other try will change it. */
export const isFinal = ({ reason: { _tag } }: ClusterRefusal): boolean => _tag === "Forbidden" || _tag === "Invalid";

/** What Node says of a certificate that it does not trust, and what a person can do about it. */
const CERTIFICATES: Readonly<Record<string, string>> = {
  CERT_HAS_EXPIRED: "its certificate has expired",
  CERT_NOT_YET_VALID: "its certificate isn't valid yet",
  DEPTH_ZERO_SELF_SIGNED_CERT: "its certificate isn't trusted. Add the CA of the cluster",
  ERR_TLS_CERT_ALTNAME_INVALID: "its certificate is for another name. Set the name that it is for",
  SELF_SIGNED_CERT_IN_CHAIN: "its certificate isn't from a CA that is trusted. Add the CA of the cluster",
  UNABLE_TO_GET_ISSUER_CERT: "its certificate isn't from a CA that is trusted. Add the CA of the cluster",
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: "its certificate isn't from a CA that is trusted. Add the CA of the cluster",
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: "its certificate isn't from a CA that is trusted. Add the CA of the cluster",
};

/** Why there is no connection to it, by what TLS says. */
export const notOverTls = ({ code, detail }: { readonly code: string | null; readonly detail: string }) => {
  const why = code === null ? undefined : CERTIFICATES[code];
  return why === undefined
    ? refusal("Unreachable", `there is no TLS connection: ${Excerpt.line(detail)}`)
    : refusal("Certificate", why);
};

/** What the cluster has answered, or why the client did not ask. Operations of the client have classes of their own for some. */
interface Answered {
  readonly _tag: Exclude<KubernetesOpError, HttpClientError.HttpClientError>["_tag"];
  readonly message: string;
  /** `v1.Status`, where the cluster itself has answered. */
  readonly body?: unknown;
}
/** All that the client fails with. */
export type ApiError = HttpClientError.HttpClientError | Answered;

/** What a request is about, and what follows for its errors. */
export interface How {
  /** What was asked for, for where the cluster does not say. */
  readonly what: string;
  /** Whether it may have been done although no answer says so. */
  readonly isChange?: boolean;
  /** Set where an answer may repeat values of a Secret: then only the fields are told. */
  readonly isSecret?: boolean;
}
interface Asked extends How {
  readonly token: Redacted.Redacted;
}

const UNCLEAR = "Nobody knows whether the cluster did it. Look at how things are before you do it again.";

/** Takes the token out of what a cluster says, which may repeat what it was sent. To be done before anything is cut. */
const withoutToken = (text: string, token: Redacted.Redacted): string => {
  const value = Redacted.value(token);
  return value === "" ? text : text.replaceAll(value, "•••");
};

const SAID = 500;
/** What a cluster says outside of an answer, such as in a watch: on one line, and not all of a long one. */
export const saidShortly = (text: string, token: Redacted.Redacted): string =>
  Excerpt.start(withoutToken(Excerpt.line(text), token), SAID);

/** What the cluster answered, as far as it may be told. */
const saidIn = (error: Answered, status: Status, { token, what, isSecret }: Asked): string => {
  if (isSecret === true) {
    const fields = (status.details?.causes ?? []).flatMap(({ field }) => field ?? []);
    const where = fields.length === 0 ? "" : ` (${fields.join(", ")})`;
    return `${what}: ${status.reason ?? error._tag}${where}. The cluster's words aren't shown, as they may repeat the Secret.`;
  }
  return Excerpt.counted(withoutToken(Excerpt.line(error.message), token) || what, LONGEST);
};

/** Connecting fails with a refusal of ours, which the client wraps. */
const isRefusal = Schema.is(ClusterRefusal);

const transportRefusal = ({ reason }: HttpClientError.HttpClientError, isChange: boolean): ClusterRefusal => {
  if (reason._tag === "TransportError" && isRefusal(reason.cause)) {
    return reason.cause;
  }
  return isChange
    ? refusal("Unclear", `The connection broke off. ${UNCLEAR}`)
    : refusal("Unreachable", "it doesn't answer");
};

/** Why it was not done, for all that the client can fail with. Nothing of the token is in it, and nothing of a Secret. */
export const refusalOf = (error: ApiError, asked: Asked): ClusterRefusal => {
  const isChange = asked.isChange === true;
  if (error._tag === "HttpClientError") {
    return transportRefusal(error, isChange);
  }
  const status = statusIn(error.body);
  const said = saidIn(error, status, asked);
  switch (error._tag) {
    case "Unauthorized":
      return refusal("SignIn", "the cluster doesn't take the token. Enter a new one");
    case "Forbidden":
      return refusal("Forbidden", said);
    case "NotFound":
      return refusal("Missing", said);
    case "Conflict":
      return refusal("Conflict", said);
    case "BadRequest":
    case "InvalidInput":
    case "UnprocessableEntity":
      return refusal("Invalid", said);
    case "TooManyRequests":
      return refusal("Other", said);
    // The client has no class for 410, and for others that are rare.
    case "UnknownKubernetesError":
      return refusal(status.reason === "Expired" || status.reason === "Gone" ? "Expired" : "Other", said);
    case "BadGateway":
    case "GatewayTimeout":
    case "InternalServerError":
    case "KubernetesParseError":
    case "Locked":
    case "SdkError":
    case "ServiceUnavailable":
      return isChange ? refusal("Unclear", `${said} ${UNCLEAR}`) : refusal("Other", said);
  }
};
