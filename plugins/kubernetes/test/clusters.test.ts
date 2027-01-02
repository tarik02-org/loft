import { expect, layer, vi } from "@effect/vitest";
import { onlyIn } from "@loft/domain/Zones";
import { HostClosed } from "@loft/plugin/server/PortConnection";
import * as Effect from "effect/Effect";

import { WayId } from "../src/Cluster.ts";
import type { ClusterId, SaveCluster } from "../src/Cluster.ts";
import { directly } from "../src/server/api/connecting.ts";
import { Clusters } from "../src/server/Clusters.ts";
import { clustersIn } from "../src/server/kubeconfig.ts";
import { ClustersHere, HARBOUR, kept, off, offer, PIER, said, wanted } from "./clustersHere.ts";
import { fakeCluster, TOKEN } from "./fakeCluster.ts";

const refusal = <A, E extends { readonly message: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.flip(effect), ({ message }) => message);

/** A cluster, and how one connects to it. */
const clusterFor = Effect.fnUntraced(function* (name: string, more: Partial<SaveCluster> = {}) {
  const cluster = yield* fakeCluster();
  const { address, ca } = cluster.at;
  const credential = kept(`${name}-token`, { token: TOKEN });
  return { ...cluster, wanted: wanted(name, { address, ca, credential, ...more }) };
});
const stateOf = Effect.fnUntraced(function* (id: ClusterId) {
  const clusters = yield* Clusters;
  return (yield* clusters.statuses).find(({ key }) => key === id)?.status;
});

layer(ClustersHere, { excludeTestServices: true, timeout: "1 minute" })("clusters", (it) => {
  it.effect("are kept once they take the token, and say who that is and what it may do", () =>
    Effect.gen(function* () {
      const { save, list } = yield* Clusters;
      const { wanted: home, forbids } = yield* clusterFor("home");
      forbids.add("patch deployments");
      const { id } = yield* save(home);
      expect((yield* list).find((one) => one.id === id)).toEqual({ ...home, id });
      expect(yield* stateOf(id)).toMatchObject({
        state: { _tag: "Well" },
        facts: [
          { value: { text: "Connected" } },
          { name: "Signed in as", value: { text: "system:serviceaccount:loft:loft" } },
          { name: "Agents can", value: { text: "read and run commands" } },
        ],
      });
    }).pipe(Effect.scoped),
  );

  it.effect("are refused with what is wrong: the certificate, its name, the token, or that nobody answers", () =>
    Effect.gen(function* () {
      const { save, list } = yield* Clusters;
      const { wanted: one, at } = yield* clusterFor("wrong");
      const other = yield* fakeCluster({ name: "kubernetes.example", type: "dns" });
      const begins = "Loft can't use wrong: ";
      expect(yield* refusal(save({ ...one, ca: null }))).toBe(
        `${begins}its certificate isn't trusted. Add the CA of the cluster`,
      );
      // The CA of another cluster.
      expect(yield* refusal(save({ ...one, ca: other.at.ca }))).toMatch(/certificate isn't (?:trusted|from a CA)/);
      const named = { ...one, address: other.at.address, ca: other.at.ca };
      expect(yield* refusal(save(named))).toBe(
        `${begins}its certificate is for another name. Set the name that it is for`,
      );
      // Somebody may have switched it off for all of Node.
      yield* Effect.acquireRelease(
        Effect.sync(() => vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0")),
        () => Effect.sync(() => vi.unstubAllEnvs()),
      );
      expect(yield* refusal(save({ ...one, ca: other.at.ca }))).toMatch(/certificate isn't (?:trusted|from a CA)/);
      expect((yield* save({ ...named, name: "by-name", serverName: "kubernetes.example" })).name).toBe("by-name");
      const credential = kept("old-token", { token: "old" });
      expect(yield* refusal(save({ ...one, credential }))).toBe(
        `${begins}the cluster doesn't take the token. Enter a new one`,
      );
      expect(yield* refusal(save({ ...one, address: "https://127.0.0.1:1", ca: at.ca }))).toBe(
        `${begins}127.0.0.1:1 does not answer`,
      );
      expect((yield* list).some(({ name }) => name === "wrong")).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect("are reached through another host, and show their own certificate there too", () =>
    Effect.gen(function* () {
      const { save, ways } = yield* Clusters;
      const { at, port, wanted: inside } = yield* clusterFor("inside");
      const asked: Array<string> = [];
      let leads = port;
      yield* offer({
        title: "SSH hosts",
        list: Effect.succeed([
          { row: "bastion", name: "bastion", zones: onlyIn(PIER), whyNot: null },
          { row: "gate", name: "gate", zones: onlyIn(HARBOUR), whyNot: null },
        ]),
        connect: (row, to) => {
          asked.push(`${row} ${to.host}:${to.port}`);
          return row === "bastion"
            ? directly({ host: "127.0.0.1", port: leads })
            : Effect.fail(new HostClosed({ detail: "it can't be reached" }));
        },
      });
      expect((yield* ways).map(({ id }) => id)).toEqual(["ssh/bastion", "ssh/gate"]);
      const through = { ...inside, address: "https://10.0.0.1:6443", way: WayId.make("ssh/bastion") };
      // It answers there, but the certificate is for another address.
      expect(yield* refusal(save(through))).toContain("its certificate is for another name");
      const saved = yield* save({ ...through, address: at.address });
      expect([...new Set(asked)]).toEqual(["bastion 10.0.0.1:6443", `bastion 127.0.0.1:${port}`]);
      expect(yield* refusal(save({ ...through, name: "other", way: WayId.make("ssh/gate") }))).toBe(
        "gate isn't in all zones of other",
      );
      expect(yield* refusal(save({ ...through, name: "gone", way: WayId.make("ssh/gone") }))).toContain(
        "no longer exists",
      );

      // Who sits on the way and answers in place of the cluster gets no token.
      const thief = yield* fakeCluster();
      leads = thief.port;
      const ca = `${inside.ca}\n`;
      expect(yield* refusal(save({ ...through, id: saved.id, address: at.address, ca }))).toMatch(/certificate/);
      expect(thief.requests).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("say in their status what is wrong by now, and are well again once that is over", () =>
    Effect.gen(function* () {
      const { look, save } = yield* Clusters;
      const { forbids, refuses, wanted: one } = yield* clusterFor("status");
      const { id } = yield* save(one);
      kept("status-token", { token: "revoked" });
      yield* look(id, true);
      expect((yield* stateOf(id))?.state).toMatchObject({ says: "Token refused", needsPerson: true });
      kept("status-token", { token: TOKEN });
      forbids.add("list pods");
      yield* look(id, true);
      expect((yield* stateOf(id))?.state).toMatchObject({
        says: "Missing rights",
        why: "The ServiceAccount can't list pods in all namespaces. Bind it to the role for Loft.",
      });
      forbids.clear();
      refuses.clear();
      yield* look(id, true);
      expect((yield* stateOf(id))?.state).toEqual({ _tag: "Well" });
    }).pipe(Effect.scoped),
  );

  it.effect("have a name that is theirs alone and stays, and a token for all their zones", () =>
    Effect.gen(function* () {
      const { remove, save } = yield* Clusters;
      const { wanted: one } = yield* clusterFor("names");
      const { id } = yield* save(one);
      expect(yield* refusal(save({ ...one, name: "NAMES" }))).toBe("There is a NAMES already");
      expect(yield* refusal(save({ ...one, id, name: "other" }))).toContain("names can't be renamed");
      const narrow = kept("narrow", { token: TOKEN, zones: onlyIn(PIER) });
      const both = { zones: onlyIn(PIER, HARBOUR), credential: narrow };
      expect(yield* refusal(save({ ...one, id, ...both }))).toBe("loft/narrow isn't in all zones of names");
      const login = kept("login", { kind: "login" });
      expect(yield* refusal(save({ ...one, id, credential: login }))).toBe("loft/login isn't a token");
      yield* remove(id);
      expect(said).toContain("kubernetes/names is gone, with all in it");
    }).pipe(Effect.scoped),
  );

  it.effect("are not reached while they are turned off", () =>
    Effect.gen(function* () {
      const { look, reach, save } = yield* Clusters;
      const { requests, wanted: one } = yield* clusterFor("off");
      const { id } = yield* save(one);
      off.add(id);
      const before = requests.length;
      yield* look(id, true);
      expect([yield* reach(id), requests.length]).toEqual([undefined, before]);
    }).pipe(Effect.scoped),
  );

  it.effect("tell nobody the token, whatever they answer", () =>
    Effect.gen(function* () {
      const { save } = yield* Clusters;
      const cluster = yield* clusterFor("echoes");
      cluster.refuses.set("selfsubject", [400, "BadRequest", "Strange. You sent $SENT"]);
      const message = yield* refusal(save(cluster.wanted));
      expect(message).toContain("Strange. You sent Bearer •••");
      expect(message).not.toContain(TOKEN);
    }).pipe(Effect.scoped),
  );
});

const CA = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----";
const kubeconfig = (
  user: string,
  cluster = `certificate-authority-data: ${Buffer.from(`${CA}\n`).toString("base64")}`,
) => `
apiVersion: v1
kind: Config
current-context: home
clusters:
  - name: pier
    cluster: { server: "https://pier.example" }
  - name: home-cluster
    cluster:
      server: https://10.0.0.1:6443/
      tls-server-name: kubernetes
      ${cluster}
contexts:
  - name: pier
    context: { cluster: pier, user: nobody }
  - name: home
    context: { cluster: home-cluster, user: me }
users:
  - name: me
    user: ${user}
`;
const notesOf = (user: string, cluster?: string) =>
  Effect.map(clustersIn(kubeconfig(user, cluster)), ([first]) => [first?.token, first?.notes.join(" ")]);

layer(ClustersHere)("a kubeconfig", (it) => {
  it.effect("fills in where a cluster is, the one in use first, with its token", () =>
    Effect.gen(function* () {
      const found = yield* clustersIn(kubeconfig(`{ token: "${TOKEN}" }`));
      expect(found).toEqual([
        { name: "home", address: "https://10.0.0.1:6443", ca: CA, serverName: "kubernetes", token: TOKEN, notes: [] },
        {
          name: "pier",
          address: "https://pier.example",
          ca: null,
          serverName: null,
          token: null,
          notes: [expect.stringContaining("has no token")],
        },
      ]);
    }),
  );

  it.effect("says what to do instead of a program, a client certificate, or no check of TLS", () =>
    Effect.gen(function* () {
      const instead = "Create a ServiceAccount with a manifest from “Access for Loft”, and enter its token.";
      expect(yield* notesOf("{ exec: { command: oci, apiVersion: v1 } }")).toEqual([
        null,
        `This kubeconfig signs in with a program, which Loft doesn't run. ${instead}`,
      ]);
      expect(yield* notesOf("{ client-certificate-data: aGk=, client-key-data: aGk= }")).toEqual([
        null,
        `This kubeconfig signs in with a client certificate, which Loft doesn't take. ${instead}`,
      ]);
      const [, unchecked] = yield* notesOf('{ token: "t" }', "insecure-skip-tls-verify: true");
      expect(unchecked).toContain("Loft always does");
      expect(yield* refusal(clustersIn("apiVersion: v1\nclusters: 3"))).toContain("This isn't a kubeconfig");
    }),
  );
});
