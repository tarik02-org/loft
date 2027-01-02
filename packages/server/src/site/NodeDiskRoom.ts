// oxlint-disable-next-line loft/node-in-adapters -- FileSystem of Effect does not say how full a drive is.
import { statfs } from "node:fs/promises";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

/** Nothing where the system does not tell. */
const roomAt = (path: string) =>
  Effect.tryPromise(() => statfs(path)).pipe(
    Effect.map(({ bavail, blocks, bsize }) => ({ free: bavail * bsize, size: blocks * bsize })),
    Effect.orElseSucceed(() => undefined),
  );

/** How much room the drive of a folder of this server has. */
export const DiskRoom = Context.Reference<typeof roomAt>("@loft/server/site/NodeDiskRoom", {
  defaultValue: () => roomAt,
});
