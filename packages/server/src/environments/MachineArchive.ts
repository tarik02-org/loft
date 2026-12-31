import { StorageId } from "@loft/domain/Storage";
import { Folder } from "@loft/domain/Template";
import * as Schema from "effect/Schema";

/**
 * What is left of a machine in its archive. Each folder is a compressed `tar`, cut into parts that are encrypted and
 * stored one by one, so neither the server nor the store ever has to take all of it at once.
 */
export const Archive = Schema.Struct({
  id: Schema.String,
  at: Schema.Finite,
  storage: StorageId,
  /** Where some of it may be too, which is to go. */
  alsoIn: Schema.optionalKey(StorageId),
  /** Its own key, sealed. A machine can outlive its project, so it is not the project's. */
  key: Schema.String,
  folders: Schema.Array(
    Schema.Struct({
      folder: Folder,
      parts: Schema.Array(Schema.Struct({ size: Schema.Int, sha256: Schema.String })),
    }),
  ),
});
export type Archive = typeof Archive.Type;

export const sizeOf = ({ folders }: Archive): number =>
  folders.flatMap(({ parts }) => parts).reduce((sum, { size }) => sum + size, 0);
