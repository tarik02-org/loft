import * as Arr from "effect/Array";
import * as Base64 from "effect/encoding/Base64";
import * as Yaml from "effect/encoding/Yaml";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { ClusterProblem } from "../Cluster.ts";
import type { FoundCluster } from "../Cluster.ts";
import { maybe } from "./api/maybe.ts";

const Text = maybe(Schema.String);

/** Where a cluster is. */
const Server = Schema.Struct({
  server: Schema.String,
  "certificate-authority": Text,
  "certificate-authority-data": Text,
  "insecure-skip-tls-verify": maybe(Schema.Boolean),
  "proxy-url": Text,
  "tls-server-name": Text,
});
/** How `kubectl` signs in there. */
const User = Schema.Struct({
  token: Text,
  exec: maybe(Schema.Json),
  "auth-provider": maybe(Schema.Json),
  "client-certificate": Text,
  "client-certificate-data": Text,
});
const UsedTogether = Schema.Struct({ cluster: Schema.String, user: Text });
const Kubeconfig = Schema.Struct({
  "current-context": Text,
  contexts: maybe(Schema.Array(Schema.Struct({ name: Schema.String, context: UsedTogether }))),
  clusters: maybe(Schema.Array(Schema.Struct({ name: Schema.String, cluster: Server }))),
  users: maybe(Schema.Array(Schema.Struct({ name: Schema.String, user: maybe(User) }))),
});

const INSTEAD = "Create a ServiceAccount with a manifest from “Access for Loft”, and enter its token.";

const signInOf = (user: typeof User.Type = {}): { readonly token: string | null; readonly note?: string } => {
  if (user.token !== undefined && user.token !== "") {
    return { token: user.token };
  }
  const how =
    user.exec !== undefined || user["auth-provider"] !== undefined
      ? "signs in with a program, which Loft doesn't run"
      : user["client-certificate"] !== undefined || user["client-certificate-data"] !== undefined
        ? "signs in with a client certificate, which Loft doesn't take"
        : "has no token";
  return { token: null, note: `This kubeconfig ${how}. ${INSTEAD}` };
};

const caOf = (server: typeof Server.Type): { readonly ca: string | null; readonly note?: string } => {
  const data = server["certificate-authority-data"];
  if (data !== undefined) {
    return Result.match(Base64.decodeString(data), {
      onFailure: () => ({ ca: null, note: "Its CA can't be read. Paste it below." }),
      onSuccess: (text) => ({ ca: text.trim() }),
    });
  }
  if (server["certificate-authority"] !== undefined) {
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
  const { "current-context": current, clusters = [], contexts = [], users = [] } = config;
  const found = contexts
    .toSorted((one, other) => Number(other.name === current) - Number(one.name === current))
    .flatMap(({ name, context }): ReadonlyArray<FoundCluster> => {
      const server = clusters.find((one) => one.name === context.cluster)?.cluster;
      if (server === undefined) {
        return [];
      }
      const { token, note: ofSignIn } = signInOf(users.find((one) => one.name === context.user)?.user);
      const { ca, note: ofCa } = caOf(server);
      const ofProxy =
        server["proxy-url"] === undefined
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
  return Arr.isReadonlyArrayNonEmpty(found)
    ? found
    : yield* problem("There is no context with a cluster in this kubeconfig.");
});
