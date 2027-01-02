import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";

import type { JsonObject } from "../src/server/object.ts";
import { agentOn, ClustersHere } from "./clustersHere.ts";
import { fakeCluster } from "./fakeCluster.ts";
import { deployment, named, SHOP } from "./shop.ts";

const settings = (data: JsonObject) => named("v1", "ConfigMap", "settings", { data });
const secret = (values: JsonObject) => named("v1", "Secret", "db", { stringData: values });
const manifests = (...all: ReadonlyArray<JsonObject>) => ({
  manifests: all.map((one) => JSON.stringify(one)).join("\n---\n"),
});

const agentAt = Effect.fnUntraced(function* (name: string) {
  const cluster = yield* fakeCluster();
  const agent = yield* agentOn(name, cluster.at);
  return {
    ...cluster,
    ...agent,
    /** What was sent that changes something for good. */
    done: () => cluster.sent.filter(({ query, path }) => !query.includes("dryRun") && !path.includes("selfsubject")),
  };
});
const dataOf = (object: JsonObject | undefined) => object?.["data"];

layer(ClustersHere, { excludeTestServices: true, timeout: "1 minute" })("agents that change a cluster", (it) => {
  it.effect("show the person a diff of all at once, and do exactly that", () =>
    Effect.gen(function* () {
      const { agreed, done, of, put } = yield* agentAt("applies");
      yield* put(settings({ level: "info", port: "80" }));
      const { intents, used } = yield* agreed(
        "apply",
        manifests(settings({ level: "debug" }), named("v1", "ConfigMap", "new", { data: { a: "1" } })),
      );
      expect(intents).toMatchObject([
        {
          target: "applies/shop/ConfigMap/settings",
          group: ["applies/shop", "applies"],
          detail: expect.stringContaining('-  level: info\n+  level: debug\n   port: "80"'),
        },
        { target: "applies/shop/ConfigMap/new", detail: expect.stringContaining("--- /dev/null\n") },
      ]);
      expect(used.text).toBe("Applied shop/ConfigMap/settings, shop/ConfigMap/new in applies.");
      expect(done().map(({ query }) => query)).toEqual([
        "fieldManager=loft&force=false",
        "fieldManager=loft&force=false",
      ]);
      expect(dataOf(of(settings({})))).toEqual({ level: "debug", port: "80" });

      // Nobody is asked about what is so already.
      const again = yield* agreed("apply", manifests(settings({ level: "debug" })));
      expect([again.intents, again.used.text]).toEqual([[], "Already so: shop/ConfigMap/settings."]);
    }).pipe(Effect.scoped),
  );

  it.effect("do not apply to what somebody has changed meanwhile, but to what only its controllers wrote into", () =>
    Effect.gen(function* () {
      const { agreed, intended, of, put, take } = yield* agentAt("meanwhile");
      const wanted = manifests(settings({ level: "debug" }));
      yield* put(settings({ level: "info" }));
      const shown = yield* intended("apply", wanted);
      const changed = yield* agreed("apply", wanted, put(settings({ level: "info", port: "80" })));
      expect(changed.used).toEqual({
        text: expect.stringContaining("was changed by somebody else meanwhile, so it was not applied"),
        isError: true,
      });
      expect(dataOf(of(settings({})))).toEqual({ level: "info", port: "80" });
      // Loft asks for it again once the person has said yes, and refuses it if it is not the same.
      expect(yield* intended("apply", wanted)).not.toEqual(shown);

      // It was shown as a new one, or as a change of one that is gone since.
      const fresh = named("v1", "ConfigMap", "fresh", { data: { a: "1" } });
      const theirs = named("v1", "ConfigMap", "fresh", { data: { a: "theirs" } });
      const made = yield* agreed("apply", manifests(fresh), put(theirs));
      expect(made.used.text).toContain("was changed by somebody else meanwhile");
      expect(dataOf(of(fresh))).toEqual({ a: "theirs" });
      const again = yield* agreed("apply", manifests(fresh), Effect.andThen(take(theirs), put(theirs)));
      expect(again.used.text).toContain("was changed by somebody else meanwhile");
      expect(dataOf(of(fresh))).toEqual({ a: "theirs" });
      const gone = yield* agreed("apply", manifests(fresh), take(theirs));
      expect(gone.used.text).toContain("was changed by somebody else meanwhile");
      expect(of(fresh)).toBeUndefined();

      const web = deployment("web");
      yield* put(web);
      const scaled = manifests(named("apps/v1", "Deployment", "web", { spec: { replicas: 5 } }));
      const status = put({ ...web, status: { readyReplicas: 1 } });
      expect((yield* agreed("apply", scaled, status)).used.isError).toBe(false);
      expect(of(web)?.["spec"]).toMatchObject({ replicas: 5 });
    }).pipe(Effect.scoped),
  );

  it.effect("say that a Secret changes, and never a value, also not where the cluster repeats one", () =>
    Effect.gen(function* () {
      const { agreed, intended, put, refuses } = yield* agentAt("secrets");
      const old = Buffer.from("correct horse").toString("base64");
      yield* put(named("v1", "Secret", "db", { data: { password: old, user: "bWU=" } }));
      const next = secret({ password: "battery staple" });
      const { intents, used } = yield* agreed("apply", manifests(next));
      const [intent] = intents;
      expect(intent?.detail).toContain(
        "-  password: (13 bytes, not shown)\n+  password: (14 bytes, not shown, changed)",
      );
      refuses.set("PATCH api/v1/namespaces/shop/secrets", [400, "BadRequest", "can't read battery staple"]);
      const refused = yield* Effect.flip(intended("apply", manifests(secret({ password: "x" }))));
      for (const text of [JSON.stringify(intents), used.text, refused.message]) {
        expect(text).not.toMatch(/battery staple|correct horse|YmF0dGVye/);
        expect(text).not.toContain(old);
      }
      // What an agent was shown in place of a value is no value.
      const shown = yield* Effect.flip(intended("apply", manifests(secret({ password: "(13 bytes, not shown)" }))));
      expect(shown.message).toContain("Leave out the keys that stay as they are");
    }).pipe(Effect.scoped),
  );

  it.effect("are led to Git where Flux applies it, and need the person's own word to do it all the same", () =>
    Effect.gen(function* () {
      const { agreed, done, intended, put } = yield* agentAt("flux");
      yield* Effect.forEach(SHOP, put);
      const web = { kind: "deployment", name: "web", namespace: "shop" };
      const replicas = manifests(named("apps/v1", "Deployment", "web", { spec: { replicas: 5 } }));
      for (const [tool, input] of [
        ["apply", replicas],
        ["scale", { ...web, replicas: 5 }],
        ["delete", web],
      ] as const) {
        const { message } = yield* Effect.flip(intended(tool, input));
        expect(message).toContain("HelmRelease shop/web applies shop/Deployment/web with Flux, which will undo this.");
        expect(message).toContain("It comes from ./apps/shop of ssh://git@git.example/harbour/infra. Change it there");
        expect(yield* intended(tool, { ...input, despiteFlux: true })).toMatchObject([
          { isForPerson: true, doubt: expect.stringContaining("which will undo this") },
        ]);
      }
      // Flux leaves a restart alone.
      const { intents, used } = yield* agreed("restart", web);
      expect(intents).toEqual([{ target: "flux/shop/Deployment/web", group: ["flux/shop", "flux"], detail: "" }]);
      expect(used.text).toContain("shop/Deployment/web in flux restarts");
      expect(done()).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect("have Flux look again, leave something alone and go on with it", () =>
    Effect.gen(function* () {
      const { agreed, intended, of, put } = yield* agentAt("asks");
      yield* Effect.forEach(SHOP, put);
      const release = { kind: "helmrelease", name: "web", namespace: "shop" };
      const kept = SHOP.find((one) => one["kind"] === "HelmRelease") ?? {};
      const { intents } = yield* agreed("reconcile", { ...release, withSource: true });
      expect(intents.map(({ target }) => target)).toEqual([
        "asks/shop/HelmRelease.helm.toolkit.fluxcd.io/web",
        "asks/shop/HelmRepository.source.toolkit.fluxcd.io/charts",
      ]);
      expect(of(kept)).toMatchObject({
        metadata: { annotations: { "reconcile.fluxcd.io/requestedAt": expect.any(String) } },
      });
      yield* agreed("suspend", release);
      expect(of(kept)).toMatchObject({ spec: { suspend: true } });
      expect((yield* Effect.flip(intended("reconcile", release))).message).toContain("is suspended");
      yield* agreed("resume", release);
      expect(of(kept)).toMatchObject({ spec: { suspend: false } });
      const pod = { kind: "deployment", name: "web", namespace: "shop" };
      expect((yield* Effect.flip(intended("suspend", pod))).message).toContain("is nothing of Flux");
    }).pipe(Effect.scoped),
  );

  it.effect("delete the very one that the person was shown, and not another of its name", () =>
    Effect.gen(function* () {
      const { agreed, of, put, take } = yield* agentAt("deletes");
      const one = settings({ a: "1" });
      const target = { kind: "configmap", name: "settings", namespace: "shop" };
      yield* put(one);
      const replaced = yield* agreed("delete", target, Effect.andThen(take(one), put(one)));
      expect(replaced.intents).toMatchObject([
        { detail: expect.stringMatching(/^Created .*\nUID [0-9a-f-]{36}$/), doubt: expect.any(String) },
      ]);
      expect(replaced.used.isError).toBe(true);
      expect(of(one)).toBeDefined();
      expect((yield* agreed("delete", target)).used.text).toBe("Deleted shop/ConfigMap/settings in deletes.");
      expect(of(one)).toBeUndefined();
    }).pipe(Effect.scoped),
  );

  it.effect("never send a change twice, and say so where nobody knows whether it was made", () =>
    Effect.gen(function* () {
      const { agreed, breaks, done, put } = yield* agentAt("breaks");
      yield* put(deployment("web"));
      breaks.add("deployments/web");
      const { used } = yield* agreed("restart", { kind: "deployment", name: "web", namespace: "shop" });
      expect(used).toEqual({ text: expect.stringContaining("Nobody knows whether the cluster did it"), isError: true });
      expect(done()).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect("ask about nothing that a person can't look at whole", () =>
    Effect.gen(function* () {
      const { intended } = yield* agentAt("long");
      const long = manifests(settings({ text: Array.from({ length: 3000 }, (_, at) => `line ${at}`).join("\n") }));
      expect((yield* Effect.flip(intended("apply", long))).message).toContain("too long for the person to look at");
    }).pipe(Effect.scoped),
  );
});
