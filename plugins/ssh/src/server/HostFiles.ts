import type { EditedText, FileMovedOn, Folder } from "@loft/domain/FilePlace";
import type * as ByteSource from "@loft/utils/ByteSource";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";

import type { HostId, HostProblem, HostUntrusted } from "../Host.ts";
import type { HostFile } from "../HostFile.ts";

type OnHost<A, E = never, R = never> = Effect.Effect<A, E | HostProblem | HostUntrusted, R>;

/** Files of hosts over SFTP, by their full paths. */
export class HostFiles extends Context.Service<
  HostFiles,
  {
    /** Where one is after signing in. */
    readonly home: (id: HostId) => OnHost<string>;
    /** What is in a folder. A link is told as what it leads to. */
    readonly folder: (id: HostId, path: string) => OnHost<Folder>;
    readonly read: (id: HostId, path: string) => OnHost<HostFile>;
    /** Its bytes, for as long as the scope is open. */
    readonly open: (
      id: HostId,
      path: string,
    ) => OnHost<
      { readonly source: ByteSource.ByteSource<HostProblem>; readonly modifiedAt: number },
      never,
      Scope.Scope
    >;
    /** Writes a text into the file that is there, which keeps its owner and its rights, or into a new one. */
    readonly save: (id: HostId, path: string, text: EditedText) => OnHost<void, FileMovedOn>;
    readonly makeFolder: (id: HostId, path: string) => OnHost<void>;
    /** Nothing is written over. */
    readonly rename: (id: HostId, from: string, to: string) => OnHost<void>;
    /** With all that is in it. Of a link, the link alone. */
    readonly remove: (id: HostId, path: string) => OnHost<void>;
    readonly isThere: (id: HostId, path: string) => OnHost<boolean>;
    /**
     * Writes bytes from there on into a file, which is made if there is none. `onWritten` hears how far it is whole, also
     * if the bytes break off.
     */
    readonly write: <E>(
      id: HostId,
      path: string,
      from: number,
      bytes: Stream.Stream<Uint8Array, E>,
      onWritten: (to: number) => void,
    ) => OnHost<void, E>;
    /** Puts a file in the place of another one, whose rights it gets, or where there was none. */
    readonly replace: (id: HostId, from: string, to: string) => OnHost<void>;
  }
>()("@loft/plugin-ssh/server/HostFiles") {}
