import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { replaceExisting } from "./HostFilesLive.ts";
import type { SftpRefusal } from "./NodeSftp.ts";

const denied: SftpRefusal = { _tag: "SftpRefusal", reason: "Forbidden", message: "denied" };
const failed = Effect.fail(denied);

for (const refusal of ["rename", "chmod"]) {
  it.effect(`keeps the original when the host refuses ${refusal}`, () =>
    Effect.gen(function* () {
      let contents = "original";
      const publish = Effect.sync(() => {
        contents = "upload";
      });
      const sftp = {
        setMode: () => (refusal === "chmod" ? failed : Effect.void),
        renameOver: () => (refusal === "rename" ? failed : publish),
        removeFile: () =>
          Effect.sync(() => {
            contents = "";
          }),
        rename: () => failed,
      };

      const result = yield* Effect.flip(replaceExisting(sftp, "part", "destination", 0o600));
      expect(contents).toBe("original");
      expect(result).toEqual(denied);
    }),
  );
}
