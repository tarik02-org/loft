import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { agentOn, ClustersHere } from "./clustersHere.ts";
import { fakeCluster } from "./fakeCluster.ts";
import { deployment, named } from "./shop.ts";

const pod = (name: string, isReady: boolean) =>
  named(
    "v1",
    "Pod",
    name,
    {
      spec: { containers: [{ name: "web" }, { name: "proxy" }] },
      status: { phase: "Running", conditions: [{ type: "Ready", status: isReady ? "True" : "False" }] },
    },
    { labels: { app: "web" } },
  );
const web = { kind: "deployment", name: "web", namespace: "shop" };

const agentAt = Effect.fnUntraced(function* (name: string) {
  const cluster = yield* fakeCluster();
  const agent = yield* agentOn(name, cluster.at);
  yield* cluster.put(deployment("web"));
  yield* cluster.put(pod("web-a", false));
  yield* cluster.put(pod("web-b", true));
  return { ...cluster, ...agent };
});

layer(ClustersHere, { excludeTestServices: true, timeout: "1 minute" })("commands in containers", (it) => {
  it.effect("run as the person was shown them, and answer what they printed and how they ended", () =>
    Effect.gen(function* () {
      const { agreed, ran, runs } = yield* agentAt("runs");
      const command = ["sh", "-c", "ls $HOME; exit 3"];
      runs.set(command.join(" "), { stdout: "a\nb\n", stderr: "no c\n", exitCode: 3 });
      const { intents, used } = yield* agreed("exec", { ...web, command });
      expect(intents).toMatchObject([
        {
          target: "runs/shop/Pod/web-b",
          group: ["runs/shop", "runs"],
          about: "In the pod web-b, container web",
          detail: "sh -c 'ls $HOME; exit 3'",
        },
      ]);
      expect(ran).toEqual([command]);
      expect(used.text).toContain("> a\n> b\n> --- stderr\n> no c\nExit code 3");
      // What a script gets, and by what permissions know it: what makes the pod.
      expect(used.isError).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect("are refused with the cluster's reason, and are no failure of theirs if the connection breaks", () =>
    Effect.gen(function* () {
      const { agreed, ran, refuses, runs } = yield* agentAt("breaks");
      runs.set("backup", { stdout: "half\n" });
      const broken = yield* agreed("exec", { ...web, command: ["backup"] });
      expect(broken.used).toEqual({
        text: expect.stringContaining("nobody knows how far the command got"),
        isError: true,
      });
      expect(ran).toHaveLength(1);
      refuses.set("/exec", [403, "Forbidden", 'pods "web-b" is forbidden: cannot create resource "pods/exec"']);
      const refused = yield* agreed("exec", { ...web, command: ["ls"] });
      expect(refused.used.text).toBe(
        'shop/Pod/web-b runs no command: pods "web-b" is forbidden: cannot create resource "pods/exec"',
      );
      expect(ran).toHaveLength(1);

      refuses.delete("/exec");
      runs.set("odd", { failure: "no runtime for $SENT" });
      const odd = yield* agreed("exec", { ...web, command: ["odd"] });
      expect(odd.used.text).toBe("no runtime for •••");

      refuses.set("/exec", [400, "BadRequest", "what is $SENT"]);
      const repeated = yield* agreed("exec", { ...web, command: ["ls"] });
      expect(repeated.used.text).toBe("shop/Pod/web-b runs no command: what is Bearer •••");
    }).pipe(Effect.scoped),
  );

  it.effect("are not asked about where the card would not show all of them", () =>
    Effect.gen(function* () {
      const { intended } = yield* agentAt("long");
      const command = ["sh", "-c", `echo ${"well ".repeat(4000)}; rm -rf /data`];
      const { message } = yield* Effect.flip(intended("exec", { ...web, command }));
      expect(message).toContain("too long for the person to look at");
    }).pipe(Effect.scoped),
  );

  it.effect("end for Loft after their time, with what they had printed until then", () =>
    Effect.gen(function* () {
      const { agreed, runs } = yield* agentAt("endless");
      runs.set("tail -f /log", { stdout: "begun\n", isEndless: true });
      const { used } = yield* agreed("exec", { ...web, command: ["tail", "-f", "/log"], seconds: 1 });
      expect(used.isError).toBe(true);
      expect(used.text).toMatch(/^It has not ended within 1 second, and may still run there\.\n[\s\S]*> begun$/);
    }).pipe(Effect.scoped),
  );
});
