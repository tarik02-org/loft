import * as ChildProcessUtils from "@loft/utils/ChildProcessUtils";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { systemOf } from "../site/ownComputer.ts";
import type { System } from "../site/ownComputer.ts";

export class KeyUnavailable extends Schema.TaggedError<KeyUnavailable>()("KeyUnavailable", { reason: Schema.String }) {
  override get message(): string {
    return `Loft couldn't open its key. ${this.reason} Sign in as the user who installed Loft, unlock the system keychain and restart Loft.`;
  }
}

// Neither the command line nor an error may contain the key. Even stderr may repeat the input.
const options = { stderr: "ignore", forceKillAfter: "2 seconds" } as const;
const checked = Effect.fnUntraced(
  function* (spawned: ChildProcessUtils.Spawn) {
    const process = yield* spawned;
    const text = yield* Stream.mkString(Stream.decodeText(process.stdout));
    const code = yield* process.exitCode;
    if (code !== 0) {
      return yield* new KeyUnavailable({
        reason: `${ChildProcessUtils.broken("The keychain command", code).message}.`,
      });
    }
    return text.trim();
  },
  Effect.scoped,
  Effect.timeout("15 seconds"),
  Effect.catchTags({
    PlatformError: ({ reason }) => new KeyUnavailable({ reason: `The keychain command failed: ${reason._tag}.` }),
    TimeoutError: () => new KeyUnavailable({ reason: "The keychain command timed out." }),
  }),
);

const SECURITY = "/usr/bin/security";
const SERVICE = "Loft Server";

const windows = Config.String("SystemRoot").pipe(
  Config.withDefault("C:\\Windows"),
  Config.map((root) => `${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`),
  Effect.catchTag("ConfigError", () => new KeyUnavailable({ reason: "Could not locate Windows PowerShell." })),
);
const dpapi = (operation: "Protect" | "Unprotect") => [
  "-NoProfile",
  "-NonInteractive",
  "-Command",
  `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())
$result = [System.Security.Cryptography.ProtectedData]::${operation}($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
[Console]::Out.Write([Convert]::ToBase64String($result))`,
];

/** A separate entry for each installation, including after deleting the data and installing again. */
export const systemKey = (system: System) => ({
  system,
  protect: Effect.fnUntraced(function* (key: string) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    if (system === "windows") {
      return yield* spawner
        .spawn(ChildProcess.make(yield* windows, dpapi("Protect"), { ...options, stdin: ChildProcessUtils.stdin(key) }))
        .pipe(checked);
    }
    const id = yield* (yield* SecureRandom.SecureRandom).uuidV4();
    // The signed system tool owns the entry, not a different ad-hoc signature with each Loft update.
    const command =
      system === "macos"
        ? ChildProcess.make(SECURITY, ["-i"], {
            ...options,
            stdin: ChildProcessUtils.stdin(`add-generic-password -s "${SERVICE}" -a ${id} -w ${key}\n`),
          })
        : ChildProcess.make("secret-tool", ["store", `--label=${SERVICE}`, "application", "loft", "key", id], {
            ...options,
            stdin: ChildProcessUtils.stdin(key),
          });
    yield* spawner.spawn(command).pipe(checked);
    return id;
  }),
  recover: Effect.fnUntraced(function* (reference: string) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const command =
      system === "windows"
        ? ChildProcess.make(yield* windows, dpapi("Unprotect"), {
            ...options,
            stdin: ChildProcessUtils.stdin(reference),
          })
        : system === "macos"
          ? ChildProcess.make(SECURITY, ["find-generic-password", "-s", SERVICE, "-a", reference, "-w"], {
              ...options,
              stdin: "ignore",
            })
          : ChildProcess.make("secret-tool", ["lookup", "application", "loft", "key", reference], {
              ...options,
              stdin: "ignore",
            });
    return yield* spawner.spawn(command).pipe(checked);
  }),
});

export const SystemKey = Context.Reference<ReturnType<typeof systemKey>>("@loft/server/secrets/SystemKey", {
  defaultValue: () => systemKey(systemOf(process.platform)),
});
