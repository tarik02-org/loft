// @module-tag database
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { EnvironmentId } from "@loft/domain/Environment";
import { waitUntil } from "@loft/domain/testing/waiting";
import { ProgramHost } from "@loft/plugin/server/Programs";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { transport } from "../src/cluster/transport.ts";
import { EnvironmentProviders } from "../src/environments/EnvironmentProviders.ts";
import { tlsFiles } from "./support/clusterTls.ts";
import { added, MicrosandboxHere } from "./support/kits/microsandboxHere.ts";
import { endMachines } from "./support/kits/machinery.ts";
import { freePort } from "./support/localServer.ts";

endMachines();

layer(Layer.merge(DatabaseTest, NodeServices.layer), { excludeTestServices: true })((it) => {
  it.effect("runs programs from both runners on a sandbox server that called only one", () =>
    Effect.gen(function* () {
      const files = yield* tlsFiles;
      const start = Effect.fnUntraced(function* () {
        const provider = ConfigProvider.fromUnknown({
          ...files,
          LOFT_CLUSTER_HOST: "127.0.0.1",
          LOFT_CLUSTER_PORT: String(yield* freePort),
        });
        const services = yield* Layer.build(Layer.fresh(transport)).pipe(
          Effect.provideService(ConfigProvider.ConfigProvider, provider),
        );
        return yield* Layer.build(Layer.fresh(MicrosandboxHere)).pipe(
          Effect.provideContext(services),
          Effect.provideService(ProgramHost, { scope: yield* Effect.scope, registrations: Context.empty() }),
        );
      });
      const [first, second] = yield* Effect.all([start(), start()], { concurrency: "unbounded" });
      const { id, first: session } = yield* added.pipe(Effect.provideContext(second));
      const label = EnvironmentId.make("harbour");
      for (const node of [first, second]) {
        const providers = Context.get(node, EnvironmentProviders);
        yield* providers.all.pipe(
          waitUntil("the server to be there", (all) => all.some((one) => one.id === id && !one.away)),
        );
        const provider = yield* providers.get(id);
        if (node === first) {
          yield* provider.create({
            label,
            image: "test",
            memoryMb: 1024,
            cpus: 1,
            diskGb: 4,
            abandonedAfter: Duration.hours(1),
          });
        }
        expect(yield* provider.list).toContainEqual(expect.objectContaining({ label }));
        const received: number[] = [];
        const program = yield* provider.open(label, ["cat"], {
          stdout: (bytes) => {
            received.push(...bytes);
          },
          stderr: () => {},
        });
        yield* program.write(new Uint8Array([0, 255, 1]));
        yield* program.closeInput;
        expect(yield* program.exited).toBe(0);
        expect(received).toEqual([0, 255, 1]);
      }
      yield* session.gone;
    }),
  );
});
