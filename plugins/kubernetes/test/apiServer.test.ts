import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";

import type { JsonObject } from "../src/server/object.ts";
import { Diagnosis } from "../src/server/diagnosing.ts";
import { Clusters } from "../src/server/Clusters.ts";
import { meantBy, ofManifest } from "../src/server/api/discovery.ts";
import { applyAs, apiServer, isThere } from "./apiServer.ts";
import { OPERATOR, READER } from "../src/access.ts";
import { agentOn, ClustersHere } from "./clustersHere.ts";
import { crashing, deployment, FLUX, named, replicaSet, SHOP } from "./shop.ts";

const asDiagnosis = Schema.decodeUnknownSync(Diagnosis);

const manifest = (object: object) => ({ manifests: JSON.stringify(object) });
const settings = (name: string, level: string) => named("v1", "ConfigMap", name, { data: { level } });
const newName = () => `fresh-${crypto.randomUUID()}`;
const saying = (name: string, data: JsonObject) => named("v1", "ConfigMap", name, { data });
const inShop = { namespace: "shop" };

/** An agent on it, with the shop as Flux has made it. */
const agentAt = Effect.fnUntraced(function* (name: string, token?: string) {
  const at = yield* apiServer;
  const admin = yield* applyAs(at);
  for (const one of SHOP) {
    yield* admin("flux", one);
  }
  const web = yield* admin("flux", SHOP[6] ?? {});
  const set = yield* admin("flux", replicaSet(web));
  yield* admin("flux", crashing("web-5d4-a", set));
  const agent = yield* agentOn(name, token === undefined ? at : { ...at, token });
  const reached = yield* (yield* Clusters).reach(agent.cluster.id);
  if (reached === undefined) {
    return yield* Effect.die(new Error("The cluster is not reached"));
  }
  return { ...agent, admin, reached };
});

layer(ClustersHere.pipe(Layer.provideMerge(NodeServices.layer)), { excludeTestServices: true, timeout: "1 minute" })(
  "a real API server",
  (it) => {
    it.effect.skipIf(!isThere)("says what is wrong, for its own kinds and those of Flux", () =>
      Effect.gen(function* () {
        const { value, use } = yield* agentAt("real-reads");
        const { problems } = asDiagnosis(yield* value("diagnose", inShop));
        // Another run may have left more there.
        expect(problems.filter(({ resource }) => resource === "shop/Pod/web-5d4-a")).toMatchObject([
          {
            resource: "shop/Pod/web-5d4-a",
            reason: "CrashLoopBackOff",
            chain: [
              { resource: "shop/Deployment/web" },
              { resource: "shop/HelmRelease.helm.toolkit.fluxcd.io/web", reason: "UpgradeFailed" },
              { resource: "flux-system/Kustomization.kustomize.toolkit.fluxcd.io/shop", state: "ready" },
            ],
          },
        ]);
        expect((yield* use("list", { ...inShop, kind: "hr" })).text).toContain("Helm upgrade failed");
      }).pipe(Effect.scoped),
    );

    it.effect.skipIf(!isThere)("applies what was shown, refuses what was changed, and keeps what others set", () =>
      Effect.gen(function* () {
        const { admin, agreed, intended, use, value } = yield* agentAt("real-applies");
        yield* admin("somebody", settings("level", "info"));
        const refused = yield* Effect.flip(intended("apply", manifest(settings("level", "debug"))));
        expect(refused.message).toMatch(/conflict with "somebody".*\.data\.level/);
        const forced = { ...manifest(settings("level", "debug")), force: true };
        expect(yield* intended("apply", forced)).toMatchObject([
          {
            detail: expect.stringContaining("-  level: info\n+  level: debug"),
            doubt: expect.stringMatching(
              /^It takes over fields of shop\/ConfigMap\/level that are set by "somebody".*: \.data\.level$/,
            ),
          },
        ]);
        const late = yield* agreed("apply", forced, admin("somebody", settings("level", "warn")));
        expect(late.used.text).toContain("was changed by somebody else meanwhile");
        expect((yield* agreed("apply", forced)).used.text).toBe("Applied shop/ConfigMap/level in real-applies.");
        expect(yield* value("get", { ...inShop, kind: "cm", name: "level" })).toMatchObject({
          data: { level: "debug" },
        });

        const [theirs, ours] = [newName(), newName()];
        const made = admin("somebody", saying(theirs, { text: "theirs" }));
        const taken = yield* agreed("apply", manifest(saying(theirs, { more: "ours" })), made);
        expect(taken.used.text).toContain("was changed by somebody else meanwhile");
        expect((yield* agreed("apply", manifest(saying(ours, { text: "ours" })))).used.isError).toBe(false);
        // It was shown as taken away, and stays there, as somebody else has set it by now.
        yield* agreed("apply", manifest(saying(ours, { text: "ours", both: "1" })));
        const less = manifest(saying(ours, { text: "ours" }));
        const kept = yield* agreed("apply", less, admin("somebody", saying(ours, { both: "1" })));
        expect(kept.used.text).toContain("was changed by somebody else meanwhile");
        // Nor does it make one anew that was shown as a change of it.
        const target = { ...inShop, kind: "configmap", name: ours };
        const more = manifest(saying(ours, { text: "ours", more: "1" }));
        const gone = yield* agreed("apply", more, Effect.orDie(agreed("delete", target)));
        expect(gone.used.text).toContain("was changed by somebody else meanwhile");
        expect((yield* use("get", target)).text).toContain("not found");

        // Its status is written into between the yes and the apply, which is no change of it.
        const cache = named("apps/v1", "Deployment", "plain", { spec: { paused: true } });
        yield* admin("somebody", deployment("plain"));
        const status = admin("controller", { ...deployment("plain"), status: { replicas: 1 } });
        expect((yield* agreed("apply", manifest(cache), status)).used.isError).toBe(false);
      }).pipe(Effect.scoped),
    );

    it.effect.skipIf(!isThere)("repeats the value of a Secret in an error, which nobody is told", () =>
      Effect.gen(function* () {
        const { intended } = yield* agentAt("real-secrets");
        const broken = { ...named("v1", "Secret", "broken"), data: { password: "correct horse" } };
        const { message } = yield* Effect.flip(intended("apply", manifest(broken)));
        expect(message).toContain("The cluster's words aren't shown");
        expect(message).not.toContain("horse");
      }).pipe(Effect.scoped),
    );

    it.effect.skipIf(!isThere)("deletes the very one, scales, restarts, and has Flux look again", () =>
      Effect.gen(function* () {
        const { admin, agreed, reached, value } = yield* agentAt("real-changes");
        const one = named("v1", "ConfigMap", "gone", { data: {} });
        const target = { ...inShop, kind: "configmap", name: "gone" };
        yield* admin("somebody", one);
        const kind = ofManifest(yield* reached.kinds, "v1", "ConfigMap");
        const ref = kind && { kind, name: "gone", namespace: "shop" };
        const again = Effect.gen(function* () {
          const { head } = yield* ref === undefined ? Effect.die(new Error("No kind")) : reached.api.get(ref);
          yield* ref === undefined ? Effect.void : reached.api.remove(ref, head.uid ?? "");
          yield* admin("somebody", one);
        }).pipe(Effect.orDie);
        expect((yield* agreed("delete", target, again)).used.isError).toBe(true);

        yield* admin("somebody", deployment("plain"));
        const plain = { ...inShop, kind: "deployment", name: "plain" };
        expect((yield* agreed("scale", { ...plain, replicas: 4 })).intents).toMatchObject([
          { does: "scale real-changes/shop/Deployment/plain from 2 to 4" },
        ]);
        yield* agreed("restart", plain);
        expect(yield* value("get", plain)).toMatchObject({
          spec: {
            replicas: 4,
            template: { metadata: { annotations: { "kubectl.kubernetes.io/restartedAt": expect.any(String) } } },
          },
        });
        // None that other tests look at: nobody answers Flux's part here, so it stays asked.
        const asked = named(FLUX.kustomize, "Kustomization", "asked", {
          spec: { interval: "1h", path: "./", prune: true, sourceRef: { kind: "GitRepository", name: "asked" } },
        });
        yield* admin(
          "somebody",
          named(FLUX.git, "GitRepository", "asked", { spec: { interval: "1h", url: "https://git.example/a" } }),
        );
        yield* admin("somebody", asked);
        const flux = { ...inShop, kind: "kustomization", name: "asked", withSource: true };
        expect((yield* agreed("reconcile", flux)).used.isError).toBe(false);
      }).pipe(Effect.scoped),
    );

    it.effect.skipIf(!isThere)("tells of each change from a version on, and that one is too old", () =>
      Effect.gen(function* () {
        const { admin, reached } = yield* agentAt("real-watches");
        yield* admin("somebody", settings("watched", "one"));
        const [kind] = meantBy(yield* reached.kinds, "configmaps");
        if (kind === undefined) {
          return yield* Effect.die(new Error("No kind"));
        }
        const ref = { kind, name: "watched", namespace: "shop" };
        const { head } = yield* reached.api.get(ref);
        yield* admin("somebody", settings("watched", "two"));
        const [first] = yield* Stream.runCollect(Stream.take(reached.api.watch(ref, head.resourceVersion), 1));
        expect(first).toMatchObject({ _tag: "There", object: { raw: { data: { level: "two" } } } });
        return undefined;
      }).pipe(Effect.scoped),
    );

    it.effect.skipIf(!isThere)(
      "lets the reader of the guide read all but Secrets, and the operator change things",
      () =>
        Effect.gen(function* () {
          const at = yield* apiServer;
          const admin = yield* applyAs(at);
          const reader = yield* agentAt("real-reader", yield* admin.tokenOf(READER, "loft-reader"));
          const { statuses } = yield* Clusters;
          const status = (yield* statuses).find(({ key }) => key === reader.cluster.id)?.status;
          expect(status?.state).toEqual({ _tag: "Well" });
          expect(status?.facts).toContainEqual({
            name: "Agents can",
            value: { _tag: "Text", text: "read", since: null },
          });
          const found = asDiagnosis(yield* reader.value("diagnose"));
          expect([found.problems.length > 0, found.leftOut]).toEqual([true, undefined]);
          expect((yield* reader.use("get", { ...inShop, kind: "secret", name: "x" })).text).toContain("forbidden");
          const plain = deployment("by-operator");
          expect((yield* Effect.flip(reader.intended("apply", manifest(plain)))).message).toContain("forbidden");

          const operator = yield* agentAt("real-operator", yield* admin.tokenOf(OPERATOR, "loft-operator"));
          expect((yield* operator.agreed("apply", manifest(plain))).used.text).toContain("Applied");
          const target = { ...inShop, kind: "deployment", name: "by-operator" };
          for (const [tool, input] of [
            ["restart", target],
            ["scale", { ...target, replicas: 1 }],
            ["delete", target],
            ["suspend", { ...inShop, kind: "hr", name: "web" }],
            ["resume", { ...inShop, kind: "hr", name: "web" }],
          ] as const) {
            expect([tool, (yield* operator.agreed(tool, input)).used.isError]).toEqual([tool, false]);
          }
          const secret = named("v1", "Secret", "x", { stringData: { a: "1" } });
          expect((yield* Effect.flip(operator.intended("apply", manifest(secret)))).message).toContain("forbidden");
        }).pipe(Effect.scoped),
    );
  },
);
