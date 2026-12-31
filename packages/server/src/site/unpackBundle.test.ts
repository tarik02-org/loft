import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as Zip from "effect/encoding/Zip";

import { unpackBundle } from "./unpackBundle.ts";

layer(NodeServices.layer)("unpackBundle", (it) => {
  it.effect("marks bundled link programs executable while keeping signatures and metadata non-executable", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const to = yield* fs.makeTempDirectoryScoped({ prefix: "loft-unpack-" });
      const script = "#!/bin/sh\nexit 0\n";
      const archive = yield* Stream.fromIterable([
        Zip.file("bin/pi-env", script),
        Zip.file("link/loft-cli-linux-x64", script),
        Zip.file("link/loft-cli-linux-x64.sig", "sig"),
        Zip.file("link/loft-cli.version", "1.0.0"),
        Zip.file("server/main.mjs", "export {}"),
      ]).pipe(Stream.pipeThroughChannel(Zip.encode()), Stream.mkUint8Array);

      yield* unpackBundle(Stream.succeed(archive), to);

      const modeOf = (rel: string) => Effect.map(fs.stat(path.join(to, rel)), ({ mode }) => mode & 0o777);
      expect(yield* modeOf("bin/pi-env")).toBe(0o755);
      expect(yield* modeOf("link/loft-cli-linux-x64")).toBe(0o755);
      expect(yield* modeOf("link/loft-cli-linux-x64.sig")).toBe(0o644);
      expect(yield* modeOf("link/loft-cli.version")).toBe(0o644);
      expect(yield* modeOf("server/main.mjs")).toBe(0o644);
    }),
  );
});
