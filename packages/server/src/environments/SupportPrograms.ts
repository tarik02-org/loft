import type { SetupFailed } from "@loft/plugin/server/Setup";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** What Pi calls a system. */
export const daemonName = ({ platform, arch }: { readonly platform: string; readonly arch: string }): string =>
  `pi-env-${platform}-${arch}`;

/** The one for the server itself. */
export const daemonHere = daemonName({
  platform: process.platform === "win32" ? "windows" : process.platform,
  arch: process.arch,
});

/**
 * The programs that Loft puts on other machines, by their names in a bundle: `loft-cli-macos-arm64`, `pi-env-linux-x64`.
 * Those that did not come along with this Loft it gets from its release, and keeps in the data folder.
 */
export class SupportPrograms extends Context.Service<
  SupportPrograms,
  {
    /** Of the program itself, also while it is not here yet. Nothing if this Loft has none of that name. */
    readonly sha256: (name: string) => Effect.Effect<string | undefined>;
    /** Where it is on this server. One that is not here is got first, once for all who ask meanwhile. */
    readonly path: (name: string) => Effect.Effect<string, SetupFailed>;
    /** The same for a connection that waits only for a minute: fails while the download still goes on. */
    readonly soon: (name: string) => Effect.Effect<string, SetupFailed>;
    /** Has it be here before somebody needs it, and waits for nothing. */
    readonly ahead: (name: string) => Effect.Effect<void>;
    /** Gets what another version of Loft needs of those that are in use here, before that one starts from this folder. */
    readonly prepare: (bundle: string) => Effect.Effect<void, SetupFailed>;
  }
>()("@loft/server/environments/SupportPrograms") {}
