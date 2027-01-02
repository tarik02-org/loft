import { createAuthenticationV1SelfSubjectReview } from "@distilled.cloud/kubernetes/authentication";
import { createAuthorizationV1SelfSubjectAccessReview } from "@distilled.cloud/kubernetes/authorization";
import type { IoK8sApiAuthorizationV1ResourceAttributes } from "@distilled.cloud/kubernetes/authorization";
import * as Listed from "@loft/utils/Listed";
import * as Effect from "effect/Effect";

import type { ClusterApi } from "./api/ClusterApi.ts";

type Attributes = Required<Pick<IoK8sApiAuthorizationV1ResourceAttributes, "group" | "resource" | "verb">> &
  Pick<IoK8sApiAuthorizationV1ResourceAttributes, "subresource">;

/** Without these, agents do not find what is wrong there. */
const READS: ReadonlyArray<readonly [what: string, Attributes]> = [
  ["list pods", { group: "", resource: "pods", verb: "list" }],
  ["read logs", { group: "", resource: "pods", subresource: "log", verb: "get" }],
  ["list events", { group: "", resource: "events", verb: "list" }],
  ["list deployments", { group: "apps", resource: "deployments", verb: "list" }],
];
/** With these, they can do more than look. */
const CHANGES: typeof READS = [
  ["change resources", { group: "apps", resource: "deployments", verb: "patch" }],
  ["run commands", { group: "", resource: "pods", subresource: "exec", verb: "create" }],
];

export interface Rights {
  /** As the cluster calls whoever has the token; nothing before Kubernetes 1.28. */
  readonly who: string | undefined;
  /** What it may not read, in words. */
  readonly lacks: ReadonlyArray<string>;
  /** What it may do besides reading. */
  readonly can: ReadonlyArray<string>;
}

/** Asks a cluster whose the token is, and what it may do in all namespaces. Nothing is changed by that. */
export const rightsAt = Effect.fn("rightsAt")(function* ({ ask }: Pick<ClusterApi, "ask">) {
  const may = ([what, resourceAttributes]: (typeof READS)[number]) =>
    Effect.map(
      ask(createAuthorizationV1SelfSubjectAccessReview({ spec: { resourceAttributes } }), {
        what: "What the token may do",
      }),
      ({ status }) => ({ what, isAllowed: status?.allowed === true }),
    );
  // Alone at first: if that gets no answer, nothing does.
  const who = yield* ask(createAuthenticationV1SelfSubjectReview({}), { what: "Whose the token is" }).pipe(
    Effect.map(({ status }) => status?.userInfo?.username),
    Effect.catchReason("ClusterRefusal", "Missing", () => Effect.undefined),
  );
  const [reads, changes] = yield* Effect.all(
    [Effect.forEach(READS, may, { concurrency: 4 }), Effect.forEach(CHANGES, may, { concurrency: 2 })],
    { concurrency: 2 },
  );
  const those = (all: typeof reads, isAllowed: boolean) =>
    all.flatMap((one) => (one.isAllowed === isAllowed ? [one.what] : []));
  return { who, lacks: those(reads, false), can: those(changes, true) } satisfies Rights;
});

export const lackingSaid = ({ lacks }: Pick<Rights, "lacks">): string =>
  `The ServiceAccount can't ${Listed.or(lacks)} in all namespaces. Bind it to the role for Loft.`;
