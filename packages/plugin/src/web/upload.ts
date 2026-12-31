import type { Reason } from "@loft/utils/Reason";
import type * as Effect from "effect/Effect";
import { useContext } from "react";

import { UploadContext } from "../host/contexts.ts";
import { missing } from "../host/missing.ts";

/**
 * Sends a file of any size in pieces, by the protocol of https://tus.io, to an address of `Requests` whose half in the
 * server speaks that. It answers with the last part of the address that the upload got there. What breaks off goes on;
 * whoever interrupts it does not want the file any more. `onProgress` hears how much is there, from 0 to 1.
 */
export type Upload = (path: string, file: File, onProgress: (sent: number) => void) => Effect.Effect<string, Reason>;

export const useUpload = (): Upload => useContext(UploadContext) ?? missing();
