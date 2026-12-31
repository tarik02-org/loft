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

export class KeyUnavailable extends Schema.TaggedError<KeyUnavailable>()("KeyUnavailable", {}) {
  override get message(): string {
    return "Loft couldn't open its key. Sign in as the user who installed Loft, unlock the system keychain and restart Loft.";
  }
}

type Tool = (
  program: string,
  args: ReadonlyArray<string>,
  input?: string,
) => Effect.Effect<string, KeyUnavailable, ChildProcessSpawner.ChildProcessSpawner>;

// Neither the command line nor an error may contain the key. Even stderr may repeat the input.
const run: Tool = Effect.fnUntraced(
  function* (program, args, input) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const process = yield* spawner.spawn(
      ChildProcess.make(program, args, {
        stdin: input === undefined ? "ignore" : Stream.succeed(new TextEncoder().encode(input)),
        stderr: "ignore",
        forceKillAfter: "2 seconds",
      }),
    );
    const text = yield* Stream.mkString(Stream.decodeText(process.stdout));
    if ((yield* process.exitCode) !== 0) {
      return yield* new KeyUnavailable();
    }
    return text.trim();
  },
  Effect.scoped,
  Effect.timeout("15 seconds"),
  Effect.catchTags({ PlatformError: () => new KeyUnavailable(), TimeoutError: () => new KeyUnavailable() }),
);

const SECURITY = "/usr/bin/security";
const SERVICE = "Loft Server";

const windows = Config.String("SystemRoot").pipe(Config.withDefault("C:\\Windows"));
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

const onWindows = (tool: Tool, operation: "Protect" | "Unprotect", input: string) =>
  windows.pipe(
    Effect.catchTag("ConfigError", () => new KeyUnavailable()),
    Effect.flatMap((root) =>
      tool(`${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`, dpapi(operation), input),
    ),
  );

/** A separate entry for each installation, including after deleting the data and installing again. */
export const systemKey = (system: System, tool: Tool) => ({
  system,
  protect: Effect.fnUntraced(function* (key: string) {
    if (system === "windows") {
      return yield* onWindows(tool, "Protect", key);
    }
    const id = yield* (yield* SecureRandom.SecureRandom).uuidV4();
    if (system === "macos") {
      // The signed system tool owns the entry, not a different ad-hoc signature with each Loft update.
      yield* tool(SECURITY, ["-i"], `add-generic-password -s "${SERVICE}" -a ${id} -w ${key}\n`);
    } else {
      yield* tool("secret-tool", ["store", `--label=${SERVICE}`, "application", "loft", "key", id], key);
    }
    return id;
  }),
  recover: (reference: string) => {
    switch (system) {
      case "windows":
        return onWindows(tool, "Unprotect", reference);
      case "macos":
        return tool(SECURITY, ["find-generic-password", "-s", SERVICE, "-a", reference, "-w"]);
      case "linux":
        return tool("secret-tool", ["lookup", "application", "loft", "key", reference]);
    }
  },
});

export const SystemKey = Context.Reference<ReturnType<typeof systemKey>>("@loft/server/secrets/SystemKey", {
  defaultValue: () => systemKey(systemOf(process.platform), run),
});
