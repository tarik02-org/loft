import { FileMovedOn, Folder } from "@loft/domain/FilePlace";
import type { SentAgain } from "@loft/domain/sentAgain";
import { made } from "@loft/domain/newId";
import { TerminalId } from "@loft/domain/Terminal";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { HostFile, onHost, SaveText } from "./HostFile.ts";
import { FoundHost, Host, HostId, HostProblem, HostUntrusted, NewHost, SaveHost, Shell, ShownKey } from "./Host.ts";

const NOT_THERE = Schema.Union([HostProblem, HostUntrusted]);

/** What the app asks. */
export class SshRpcs extends RpcGroup.make(
  Rpc.make("hosts", { success: Schema.Array(Host) }),
  Rpc.make("saveHost", { payload: { ...made, ...SaveHost.fields }, success: Host, error: HostProblem }),
  /** All or none. Those that are there already by their names are left as they are. */
  Rpc.make("addHosts", { payload: { hosts: Schema.Array(NewHost) }, error: HostProblem }),
  /** What a config of `ssh` says of hosts. */
  Rpc.make("readConfig", { payload: { text: Schema.String }, success: Schema.Array(FoundHost), error: HostProblem }),
  Rpc.make("removeHost", { payload: { id: HostId }, error: HostProblem }),
  /**
   * The key of the first one on the way to a host, or of the host itself, that a person has to look at; nothing if there
   * is none. With `isAnew` also those that are trusted are asked, whether they still show the same.
   */
  Rpc.make("untrusted", {
    payload: { id: HostId, isAnew: Schema.Boolean },
    success: Schema.NullOr(ShownKey),
    error: HostProblem,
  }),
  Rpc.make("trust", { payload: { id: HostId, key: ShownKey.fields.key } }),
  Rpc.make("shells", { success: Schema.Array(Shell) }),
  /** The shell of a tab, which is opened if there is none; without a tab, the one that the page of the host has. */
  Rpc.make("openShell", {
    payload: {
      id: HostId,
      tab: Schema.NullOr(Schema.String),
      /** Where it begins, if not where one is after signing in. */
      folder: Schema.optionalKey(onHost.path),
      /** Another one in the place of this one, which has ended. */
      instead: Schema.NullOr(TerminalId),
    },
    error: NOT_THERE,
  }),
  /** Where one is on a host after signing in. */
  Rpc.make("home", { payload: { id: HostId }, success: Schema.String, error: NOT_THERE }),
  Rpc.make("folder", { payload: onHost, success: Folder, error: NOT_THERE }),
  Rpc.make("file", { payload: onHost, success: HostFile, error: NOT_THERE }),
  Rpc.make("saveText", { payload: SaveText.fields, error: Schema.Union([HostProblem, HostUntrusted, FileMovedOn]) }),
  Rpc.make("makeFolder", { payload: onHost, error: NOT_THERE }),
  Rpc.make("rename", { payload: { ...onHost, to: onHost.path }, error: NOT_THERE }),
  Rpc.make("removeFile", { payload: onHost, error: NOT_THERE }),
  Rpc.make("closeShell", { payload: { tab: Schema.String } }),
) {}

/** Why it does no harm to send each once more. */
export const SENT_AGAIN = {
  hosts: "read",
  saveHost: "once",
  addHosts: "same",
  readConfig: "read",
  removeHost: "gone",
  shells: "read",
  untrusted: "read",
  trust: "same",
  // It has the ID of its tab, or that of the one it takes the place of.
  openShell: "same",
  home: "read",
  folder: "read",
  file: "read",
  // Of the text that is there by then it says that it has moved on, and the app sees that it is the same.
  saveText: "same",
  removeFile: "gone",
  closeShell: "gone",
} as const satisfies Record<string, SentAgain>;
