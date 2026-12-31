import * as NodeServices from "@effect/platform-node/NodeServices";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { expect, layer } from "@effect/vitest";

import { gitBashFolders } from "./gitBash.ts";

layer(NodeServices.layer)((it) => {
  it.effect("finds the Bash of Git where its installer puts it, for all users or for one, and nothing without it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const folder = yield* fs.makeTempDirectoryScoped();
      const env = ConfigProvider.layer(
        ConfigProvider.fromUnknown({ ProgramFiles: `${folder}/all`, LOCALAPPDATA: `${folder}/own` }),
      );
      const found = Effect.provide(gitBashFolders, env);
      const install = Effect.fnUntraced(function* (at: string) {
        yield* fs.makeDirectory(`${folder}/${at}`, { recursive: true });
        yield* fs.writeFileString(`${folder}/${at}/bash.exe`, "");
      });
      expect(yield* found).toEqual([]);
      yield* install("own/Programs/Git/bin");
      expect(yield* found).toEqual([`${folder}/own/Programs/Git/bin`]);
      yield* install("all/Git/bin");
      expect(yield* found).toEqual([`${folder}/all/Git/bin`, `${folder}/own/Programs/Git/bin`]);
    }),
  );
});
