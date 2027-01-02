import * as Base64 from "effect/encoding/Base64";
import * as Yaml from "effect/encoding/Yaml";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { ClusterProblem } from "../Cluster.ts";
import type { FoundCluster } from "../Cluster.ts";

const Text = Schema.optionalKey(Schema.NullOr(Schema.String));

/** What of a kubeconfig says where a cluster is, and how `kubectl` signs in there. */
const Kubeconfig = Schema.Struct({
  "current-context": Text,
  contexts: Schema.optionalKey(
    Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          name: Schema.String,
          context: Schema.Struct({ cluster: Schema.String, user: Schema.optionalKey(Schema.NullOr(Schema.String)) }),
        }),
      ),
    ),
  ),
  clusters: Schema.optionalKey(
    Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          name: Schema.String,
          cluster: Schema.Struct({
            server: Schema.String,
            "certificate-authority": Text,
            "certificate-authority-data": Text,
            "insecure-skip-tls-verify": Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
            "proxy-url": Text,
            "tls-server-name": Text,
          }),
        }),
      ),
    ),
  ),
  users: Schema.optionalKey(
    Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          name: Schema.String,
          user: Schema.optionalKey(
            Schema.NullOr(
              Schema.Struct({
                token: Text,
                exec: Schema.optionalKey(Schema.Json),
                "auth-provider": Schema.optionalKey(Schema.Json),
                "client-certificate": Text,
                "client-certificate-data": Text,
                username: Text,
              }),
            ),
          ),
        }),
      ),
    ),
  ),
});
type Kubeconfig = typeof Kubeconfig.Type;
type User = NonNullable<NonNullable<NonNullable<Kubeconfig["users"]>[number]["user"]>>;
type Server = NonNullable<Kubeconfig["clusters"]>[number]["cluster"];

const INSTEAD = "Create a ServiceAccount with a manifest from “Access for Loft”, and enter its token.";

const signInOf = (user: User | undefined): { readonly token: string | null; readonly note?: string } => {
  const token = user?.token ?? null;
  if (token !== null && token !== "") {
    return { token };
  }
  if (user?.exec !== undefined || user?.["auth-provider"] !== undefined) {
    return { token: null, note: `This kubeconfig signs in with a program, which Loft doesn't run. ${INSTEAD}` };
  }
  if ((user?.["client-certificate"] ?? user?.["client-certificate-data"] ?? null) !== null) {
    return {
      token: null,
      note: `This kubeconfig signs in with a client certificate, which Loft doesn't take. ${INSTEAD}`,
    };
  }
  return { token: null, note: `This kubeconfig has no token. ${INSTEAD}` };
};

const caOf = (server: Server): { readonly ca: string | null; readonly note?: string } => {
  const data = server["certificate-authority-data"] ?? null;
  if (data !== null) {
    const text = Result.getOrUndefined(Base64.decodeString(data));
    return text === undefined ? { ca: null, note: "Its CA can't be read. Paste it below." } : { ca: text.trim() };
  }
  if ((server["certificate-authority"] ?? null) !== null) {
    return {
      ca: null,
      note: "It only has the path of its CA. Paste the CA below, or the output of kubectl config view --raw --flatten.",
    };
  }
  return server["insecure-skip-tls-verify"] === true
    ? { ca: null, note: "It doesn't check the certificate of the cluster. Loft always does: paste the CA below." }
    : { ca: null };
};

const problem = (detail: string) => new ClusterProblem({ detail });
const readKubeconfig = Schema.decodeUnknownEffect(Kubeconfig);

/** The clusters of a kubeconfig, each as one of its contexts has it, and the current one first. */
export const clustersIn = Effect.fn("clustersIn")(function* (text: string) {
  const parsed = Yaml.parse(text);
  if (Result.isFailure(parsed)) {
    return yield* problem("This isn't YAML. Paste all of a kubeconfig.");
  }
  const config = yield* Effect.catchTag(readKubeconfig(parsed.success), "SchemaError", () =>
    Effect.fail(problem("This isn't a kubeconfig. Paste the output of kubectl config view --raw --flatten.")),
  );
  const { clusters, contexts, users } = config;
  const current = config["current-context"];
  const found = (contexts ?? [])
    .toSorted((one, other) => Number(other.name === current) - Number(one.name === current))
    .flatMap(({ name, context }): ReadonlyArray<FoundCluster> => {
      const server = clusters?.find((one) => one.name === context.cluster)?.cluster;
      if (server === undefined) {
        return [];
      }
      const user = users?.find((one) => one.name === context.user)?.user ?? undefined;
      const [{ token, note: ofSignIn }, { ca, note: ofCa }] = [signInOf(user), caOf(server)];
      const ofProxy =
        (server["proxy-url"] ?? null) === null
          ? undefined
          : "It goes through a proxy, which Loft can't use. Choose an SSH host to connect through.";
      return [
        {
          name,
          address: server.server.replace(/\/+$/, ""),
          ca,
          serverName: server["tls-server-name"] ?? null,
          token,
          notes: [ofSignIn, ofCa, ofProxy].filter((one) => one !== undefined),
        },
      ];
    });
  return found.length === 0 ? yield* problem("There is no context with a cluster in this kubeconfig.") : found;
});
