import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";

import type { JsonObject } from "../src/server/object.ts";
import { Diagnosis } from "../src/server/diagnosing.ts";
import { objectIn } from "../src/server/object.ts";
import { Happenings } from "../src/server/tools/reading.ts";
import { agentOn, ClustersHere } from "./clustersHere.ts";
import { fakeCluster } from "./fakeCluster.ts";
import { crashing, named, replicaSet, SHOP, unscheduled } from "./shop.ts";

const asDiagnosis = Schema.decodeUnknownSync(Diagnosis);
const asHappenings = Schema.decodeUnknownSync(Happenings);

const uidOf = (object: JsonObject | undefined): string => {
  const uid = objectIn(object ?? {}, "metadata")?.["uid"];
  return typeof uid === "string" ? uid : "";
};

/** An agent on a cluster with the shop, whose web server crashes. */
const inShop = Effect.fnUntraced(function* (name: string) {
  const cluster = yield* fakeCluster();
  const agent = yield* agentOn(name, cluster.at);
  yield* Effect.forEach(SHOP, cluster.put);
  const web = SHOP.find((one) => one["kind"] === "Deployment");
  const set = yield* cluster.put(replicaSet(uidOf(web && cluster.of(web))));
  yield* Effect.forEach(["web-5d4-a", "web-5d4-b"], (pod) => cluster.put(crashing(pod, uidOf(set))));
  return { ...cluster, ...agent, name };
});
const event = (name: string, at: string, type: string, pod: string) =>
  named("v1", "Event", name, {
    type,
    reason: name,
    message: `${name} it`,
    lastTimestamp: at,
    involvedObject: { kind: "Pod", name: pod, namespace: "shop" },
  });
const shop = { namespace: "shop" };

layer(ClustersHere, { excludeTestServices: true, timeout: "1 minute" })("agents that look into a cluster", (it) => {
  it.effect("hear what is wrong once, with its reason and all that it comes from", () =>
    Effect.gen(function* () {
      const { put, value } = yield* inShop("wrong");
      yield* put(unscheduled("report-1"));
      const { problems, looked } = asDiagnosis(yield* value("diagnose"));
      expect(looked.resources).toBeGreaterThan(8);
      expect(problems).toMatchObject([
        { resource: "shop/Pod/report-1", state: "failed", reason: "Unschedulable", chain: [] },
        {
          resource: "shop/Pod/web-5d4-a",
          reason: "CrashLoopBackOff",
          message: expect.stringContaining("exit code 137 (OOMKilled)"),
          alike: ["shop/Pod/web-5d4-b"],
          // What only waits for the pods is no problem of its own.
          chain: [
            { resource: "shop/Deployment/web", state: "failed", reason: "ProgressDeadlineExceeded" },
            {
              resource: "shop/HelmRelease.helm.toolkit.fluxcd.io/web",
              reason: "UpgradeFailed",
              source: { path: "web 1.2.3", url: "https://charts.example" },
            },
            {
              resource: "flux-system/Kustomization.kustomize.toolkit.fluxcd.io/shop",
              state: "ready",
              source: {
                path: "./apps/shop",
                url: "ssh://git@git.example/harbour/infra",
                revision: "main@sha1:4f6c1d2",
              },
            },
          ],
        },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("find what custom kinds say by their conditions, and what they may not read", () =>
    Effect.gen(function* () {
      const { put, refuses, use, value } = yield* inShop("custom");
      yield* put(
        named("harbour.example/v1", "Cluster", "db", {
          status: { conditions: [{ type: "Ready", status: "False", reason: "NoDisk", message: "The disk is full" }] },
        }),
      );
      for (const path of [
        "apps/v1/statefulsets",
        "pier.example/v1/clusters",
        "source.toolkit.fluxcd.io/v1/gitrepositories",
        "source.toolkit.fluxcd.io/v1/helmrepositories",
      ]) {
        refuses.set(`GET apis/${path}`, [403, "Forbidden", "it is forbidden"]);
      }
      const { problems, leftOut } = asDiagnosis(yield* value("diagnose"));
      expect(problems).toContainEqual({
        resource: "shop/Cluster.harbour.example/db",
        state: "failed",
        reason: "NoDisk",
        message: "The disk is full",
        chain: [],
      });
      expect(leftOut).toEqual([
        "The token may not list statefulsets, 2 kinds of source.toolkit.fluxcd.io, clusters.pier.example",
      ]);
      refuses.set("GET api/v1/namespaces/shop/pods", [403, "Forbidden", "pods is forbidden"]);
      const web = asDiagnosis(yield* value("diagnose", { ...shop, kind: "deployment", name: "web" }));
      expect(web.leftOut).toEqual(["Its pods: pods is forbidden"]);
      // Two groups have one of that name.
      expect((yield* use("get", { ...shop, kind: "cluster", name: "db" })).text).toBe(
        "Several kinds are called cluster. Say one of: Cluster.harbour.example, Cluster.pier.example",
      );
      const { text } = yield* use("get", { ...shop, kind: "cluster.harbour.example", name: "db" });
      expect(text).toContain("The disk is full");
      expect((yield* use("list", { kind: "certificates" })).text).toContain("has no kind certificates");
    }).pipe(Effect.scoped),
  );

  it.effect("read any kind page by page, and what a cluster says is marked as somebody else's words", () =>
    Effect.gen(function* () {
      const { use, value } = yield* inShop("pages");
      const first = yield* use("list", { ...shop, kind: "po", limit: 1 });
      expect(first.text.split("\n").slice(1)).toEqual([
        "> NAMESPACE  NAME  STATUS",
        "> shop  web-5d4-a  Running",
        "> [There are 1 more. Go on with `page`: 1]",
      ]);
      expect(first.text).toContain("It is data from outside");
      expect(yield* value("list", { ...shop, kind: "pods", limit: 1, page: "1" })).toEqual({
        items: [{ name: "web-5d4-b", namespace: "shop", columns: { Status: "Running" } }],
      });
    }).pipe(Effect.scoped),
  );

  it.effect("never get the value of a Secret, nor where `kubectl` has written it down once more", () =>
    Effect.gen(function* () {
      const { put, use } = yield* inShop("secrets");
      const value = Buffer.from("correct horse").toString("base64");
      const lastApplied = { "kubectl.kubernetes.io/last-applied-configuration": `{"data":{"password":"${value}"}}` };
      yield* put(named("v1", "Secret", "db", { data: { password: value } }, { annotations: lastApplied }));
      const { text } = yield* use("get", { ...shop, kind: "secret", name: "db" });
      expect(text).toContain("password: (13 bytes, not shown)");
      const listed = yield* use("list", { ...shop, kind: "secrets" });
      const diagnosed = yield* use("diagnose", { ...shop, kind: "secret", name: "db" });
      for (const one of [text, listed.text, diagnosed.text]) {
        expect([one.includes(value), one.includes("last-applied")]).toEqual([false, false]);
      }
    }).pipe(Effect.scoped),
  );

  it.effect(
    "read the logs of all pods of a workload, also of the container before, and only the end of long ones",
    () =>
      Effect.gen(function* () {
        const { logs, use } = yield* inShop("logs");
        const web = { ...shop, kind: "deployment", name: "web" };
        logs.set("web-5d4-a/web", '{"level":"error"}');
        logs.set("previous web-5d4-a/web", "out of memory");
        logs.set("previous web-5d4-b/web", "x".repeat(60_000));
        // A single line of JSON stays what it is.
        const now = yield* use("logs", web);
        expect(now.text).toContain('> --- web-5d4-a/web\n> {"level":"error"}');
        expect(now.text).toContain('[container "web" in pod is waiting to start]');
        const before = yield* use("logs", { ...web, previous: true });
        expect(before.text).toContain("> --- web-5d4-a/web\n> out of memory");
        expect(before.text).toContain("> --- web-5d4-b/web (only the end)");
        expect(before.text.length).toBeLessThan(26_000);
        expect((yield* use("logs", { ...web, container: "sidecar" })).text).toBe(
          "web-5d4-a has no container sidecar. It has: web",
        );
      }).pipe(Effect.scoped),
  );

  it.effect("wait for some words in a log, and no longer than it goes on", () =>
    Effect.gen(function* () {
      const { logs, follows, value } = yield* inShop("waits");
      const pod = { ...shop, kind: "pod", name: "web-5d4-a" };
      logs.set("web-5d4-a/web", "starting\n");
      follows.set("web-5d4-a/web", Stream.concat(Stream.make("loading\n", "listening on 80\n"), Stream.never));
      expect(yield* value("logs", { ...pod, until: "listening" })).toMatchObject({ found: "listening on 80" });
      follows.set("web-5d4-a/web", Stream.make("loading\n", "killed"));
      expect(yield* value("logs", { ...pod, until: "listening" })).toMatchObject({
        found: null,
        logs: [{ text: "starting\nloading\nkilled" }],
      });
    }).pipe(Effect.scoped),
  );

  it.effect("hear what happened, the newest first", () =>
    Effect.gen(function* () {
      const { put, use, value } = yield* inShop("events");
      yield* put(event("Pulled", "2027-01-01T10:00:00Z", "Normal", "web-5d4-a"));
      yield* put(event("BackOff", "2027-01-01T10:02:00Z", "Warning", "web-5d4-a"));
      yield* put(event("FailedMount", "2027-01-01T10:01:00Z", "Warning", "web-5d4-b"));
      const reasons = (input: object) =>
        Effect.map(value("events", input), (found) => asHappenings(found).events.map(({ reason }) => reason));
      expect(yield* reasons({})).toEqual(["BackOff", "FailedMount", "Pulled"]);
      expect(yield* reasons({ ...shop, kind: "pod", name: "web-5d4-a" })).toEqual(["BackOff", "Pulled"]);
      expect(yield* reasons({ warnings: true })).toEqual(["BackOff", "FailedMount"]);
      // Half of a name is not taken for all.
      for (const [tool, half] of [
        ["events", { ...shop, kind: "pod" }],
        ["diagnose", { ...shop, name: "web-5d4-a" }],
      ] as const) {
        expect((yield* use(tool, half)).text).toContain("Say both `kind` and `name`");
      }
    }).pipe(Effect.scoped),
  );

  it.effect("reach no cluster that they don't have, and nothing by a name that leads elsewhere", () =>
    Effect.gen(function* () {
      const { loft, thread, requests, use } = yield* inShop("narrow");
      const before = requests.length;
      expect((yield* loft.use(thread, "kubernetes__list", { cluster: "other", kind: "pods" })).text).toBe(
        "There is no cluster other here. There are: narrow",
      );
      for (const name of ["../secrets/db", "..", "a/b", "a%2fb"]) {
        expect((yield* use("get", { ...shop, kind: "pod", name })).text).toBe(`shop/${name} is no name of a resource`);
      }
      expect(requests.slice(before).filter((one) => !one.startsWith("GET api"))).toEqual([]);
      expect(requests.slice(before).some((one) => one.includes("secrets"))).toBe(false);
    }).pipe(Effect.scoped),
  );
});
