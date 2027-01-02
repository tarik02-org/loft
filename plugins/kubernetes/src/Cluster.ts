import { CredentialRef } from "@loft/domain/Credential";
import { nameIn } from "@loft/domain/limits";
import type { NameShape } from "@loft/domain/limits";
import { Zones } from "@loft/domain/Zones";
import * as Schema from "effect/Schema";

export const ClusterId = Schema.String.pipe(Schema.brand("ClusterId"));
export type ClusterId = typeof ClusterId.Type;

/** Settings, policies and agents call it by that. Policies write a `/` after it, so it has none. */
export const CLUSTER_NAME: NameShape = {
  pattern: "[A-Za-z0-9][A-Za-z0-9_.\\-]*",
  maxLength: 60,
  title: "Letters, digits, dots, dashes and underscores",
};
/** Always over TLS: nothing else may get the token. */
export const ADDRESS: NameShape = {
  pattern: "https://[^\\s/@?#]+(?:/[^\\s?#]*)?",
  maxLength: 400,
  title: "An address that begins with https://",
};
export const SERVER_NAME: NameShape = {
  pattern: "[A-Za-z0-9](?:[A-Za-z0-9.\\-]*[A-Za-z0-9])?",
  maxLength: 253,
  title: "A host name",
};

/** What it is reached through: `ssh/<the ID of the host>`. */
export const WayId = Schema.String.pipe(Schema.brand("ClusterWayId"));
export type WayId = typeof WayId.Type;

/** As people copy it, with what stands around the certificates. */
export const Certificates = Schema.String.check(
  Schema.isMaxLength(200_000),
  Schema.isPattern(/-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----/, {
    message: "Certificates begin with -----BEGIN CERTIFICATE-----",
  }),
);

const said = {
  /** What people, agents and settings call it. */
  name: nameIn(CLUSTER_NAME),
  /** Of its API. */
  address: nameIn(ADDRESS),
  /** The only ones that are trusted there. Without them, those that any browser trusts. */
  ca: Schema.NullOr(Certificates),
  /** The name that its certificate is for, where that is not the one of the address. */
  serverName: Schema.NullOr(nameIn(SERVER_NAME)),
  /** Without one, Loft connects directly. */
  way: Schema.NullOr(WayId),
  /** The token of a ServiceAccount. */
  credential: CredentialRef,
  /** What it is for: agents read it. */
  about: Schema.String,
  /** Whose threads may use it. */
  zones: Zones,
};
export const SaveCluster = Schema.Struct({ id: Schema.NullOr(ClusterId), ...said });
export type SaveCluster = typeof SaveCluster.Type;

export const Cluster = Schema.Struct({ id: ClusterId, ...said });
export type Cluster = typeof Cluster.Type;

/** What a cluster can be reached through. */
export const ClusterWay = Schema.Struct({
  id: WayId,
  name: Schema.String,
  zones: Zones,
  /** Why nothing gets through now, as a sentence. */
  whyNot: Schema.NullOr(Schema.String),
});
export type ClusterWay = typeof ClusterWay.Type;

/** A cluster as a kubeconfig has it, for the form. */
export const FoundCluster = Schema.Struct({
  name: Schema.String,
  address: Schema.String,
  ca: Schema.NullOr(Schema.String),
  serverName: Schema.NullOr(Schema.String),
  token: Schema.NullOr(Schema.String),
  /** What is in it that Loft can't use, and what to do instead. */
  notes: Schema.Array(Schema.String),
});
export type FoundCluster = typeof FoundCluster.Type;

export class ClusterProblem extends Schema.TaggedError<ClusterProblem>()("ClusterProblem", {
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}
