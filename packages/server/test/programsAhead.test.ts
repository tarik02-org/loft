import { expect, layer } from "@effect/vitest";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { EnvironmentConnections } from "../src/environments/EnvironmentConnections.ts";
import { DataDirectory } from "../src/site/DataDirectory.ts";
import { Support } from "../src/site/Support.ts";
import { awake, bringProvider, endMachines, folders } from "./support/kits/machinery.ts";
import { MachinesHere } from "./support/kits/machinesHere.ts";
import { forFile } from "./support/forFile.ts";

endMachines();

const system = process.platform === "darwin" ? "macos" : "linux";
const PROGRAM = `loft-cli-${system}-${process.arch}`;
const FILE = `${PROGRAM}.gz`;

const encodeSupport = Schema.encodeEffect(Support);

/** What a Loft has whose package lacks the program `loft` for the system of its sandboxes. */
const { link, packed } = await forFile(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const digest = yield* Digest.Digest;
    const stream = new Blob(["the program"]).stream().pipeThrough(new CompressionStream("gzip"));
    const file = yield* Effect.promise(() => new Response(stream).bytes());
    const folder = yield* fs.makeTempDirectory();
    const text = yield* encodeSupport({
      release: "v1",
      programs: {
        [PROGRAM]: {
          file: FILE,
          sha256: yield* digest.digestHex(Digest.sha256, new TextEncoder().encode("the program")),
          packed: yield* digest.digestHex(Digest.sha256, file),
        },
      },
    });
    yield* fs.writeFileString(`${folder}/support.json`, text);
    return { link: folder, packed: file };
  }).pipe(Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto))),
);

layer(Layer.provideMerge(MachinesHere, ConfigProvider.layer(ConfigProvider.fromUnknown({ LOFT_LINK_DIR: link }))), {
  excludeTestServices: true,
  timeout: "1 minute",
})("a sandbox that is connected", (it) => {
  it.effect("has Loft get the program for SSH and keys before anybody needs that", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const support = `${(yield* DataDirectory).path}/support`;
      yield* fs.makeDirectory(support, { recursive: true });
      yield* fs.writeFile(`${support}/${FILE}`, packed);

      const of = yield* folders();
      yield* bringProvider(of);
      const { box } = yield* awake(of);
      yield* (yield* EnvironmentConnections).status(box);

      const ready = Effect.orElseSucceed(fs.readDirectory(`${support}/ready`), (): ReadonlyArray<string> => []);
      const came = yield* ready.pipe(waitUntil("the program", (all) => all.some((name) => name.startsWith(PROGRAM))));
      expect(came).toHaveLength(1);
    }),
  );
});
