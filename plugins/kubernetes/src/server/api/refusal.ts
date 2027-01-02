import * as Excerpt from "@loft/utils/Excerpt";
import { taggedReason } from "@loft/utils/Reason";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as HttpClientError from "effect/http/HttpClientError";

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

/** What of `v1.Status` is more than its message. */
const Status = Schema.Struct({
  reason: Schema.optionalKey(Schema.NullOr(Schema.String)),
  details: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        causes: Schema.optionalKey(
          Schema.NullOr(Schema.Array(Schema.Struct({ field: Schema.optionalKey(Schema.String) }))),
        ),
      }),
    ),
  ),
});
const statusOf = Schema.decodeUnknownOption(Status);

/** An error of the client: it has a `message` of the cluster, and the `v1.Status` as `body`. */
export type ApiError =
  | HttpClientError.HttpClientError
  | { readonly _tag: string; readonly message: string; readonly body?: unknown };

interface Asked {
  readonly token: Redacted.Redacted;
  /** What was asked for, for where the cluster does not say. */
  readonly what: string;
  /** Whether it may have been done although no answer says so. */
  readonly isChange: boolean;
  /** Set where an answer may repeat values of a Secret: then only the fields are told. */
  readonly isSecret: boolean;
}

const UNCLEAR = "Nobody knows whether the cluster did it. Look at how things are before you do it again.";

/** Takes the token out of what a cluster says, which may repeat what it was sent. To be done before anything is cut. */
export const withoutToken = (text: string, token: Redacted.Redacted): string => {
  const value = Redacted.value(token);
  return value === "" ? text : text.replaceAll(value, "•••");
};

/** What the cluster says, as far as it may be told. */
const saidIn = (error: Exclude<ApiError, HttpClientError.HttpClientError>, { token, what, isSecret }: Asked) => {
  const status = Option.getOrUndefined(statusOf(error.body));
  if (isSecret) {
    const fields = (status?.details?.causes ?? []).flatMap(({ field }) => (field === undefined ? [] : [field]));
    return `${what}: ${status?.reason ?? error._tag}${fields.length === 0 ? "" : ` (${fields.join(", ")})`}. The cluster's words aren't shown, as they may repeat the Secret.`;
  }
  return Excerpt.counted(withoutToken(Excerpt.line(error.message), token) || what, LONGEST);
};

/** Connecting fails with a refusal of ours, which the client wraps. */
const isRefusal = Schema.is(ClusterRefusal);

const REASONS: Readonly<Record<string, RefusalReason>> = {
  BadRequest: "Invalid",
  Conflict: "Conflict",
  Forbidden: "Forbidden",
  InvalidInput: "Invalid",
  NotFound: "Missing",
  TooManyRequests: "Other",
  UnprocessableEntity: "Invalid",
};

export const refusalOf = (error: ApiError, asked: Asked): ClusterRefusal => {
  if (error._tag === "HttpClientError") {
    const cause = "reason" in error && "cause" in error.reason ? error.reason.cause : undefined;
    return isRefusal(cause)
      ? cause
      : asked.isChange
        ? refusal("Unclear", `The connection broke off. ${UNCLEAR}`)
        : refusal("Unreachable", "it doesn't answer");
  }
  // SAFETY: the other member of the union has that very tag, and is left here.
  const answered = error as Exclude<ApiError, HttpClientError.HttpClientError>;
  if (answered._tag === "Unauthorized") {
    return refusal("SignIn", "the cluster doesn't take the token. Enter a new one");
  }
  const said = saidIn(answered, asked);
  const reason = REASONS[answered._tag];
  if (reason !== undefined) {
    return refusal(reason, said);
  }
  const status = Option.getOrUndefined(statusOf(answered.body))?.reason;
  if (status === "Expired" || status === "Gone") {
    return refusal("Expired", said);
  }
  return asked.isChange && answered._tag !== "UnknownKubernetesError"
    ? refusal("Unclear", `${said} ${UNCLEAR}`)
    : refusal("Other", said);
};
