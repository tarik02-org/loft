import type { Environment, EnvironmentUnavailable } from "@loft/domain/Environment";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export type LocalSandboxOutcome =
  | { readonly _tag: "Ready"; readonly argv: ReadonlyArray<string> }
  | { readonly _tag: "Unavailable"; readonly reason: string; readonly isMissingProgram: boolean };

export interface LocalSandboxRequest {
  readonly readOnly: boolean;
  /** Chosen project folders where writes are allowed (or overlaid in read-only mode). */
  readonly folders: ReadonlyArray<string>;
  /** Explicit working directory, if any. */
  readonly cwd?: string | undefined;
}

export interface LocalSandboxArgsOptions {
  readonly program: string;
  readonly os: string;
  readonly readOnly: boolean;
  readonly write: ReadonlyArray<string>;
  readonly read: ReadonlyArray<string>;
  readonly deny: ReadonlyArray<string>;
  readonly cwd?: string | undefined;
  readonly tmp?: string | undefined;
}

const uniqueSorted = (paths: ReadonlyArray<string>): ReadonlyArray<string> =>
  [...new Set(paths.filter((one) => one !== ""))].toSorted();

/** Builds the `loft sandbox run ... --` command prefix for running a command inside `crates/sandbox`. */
export const localSandboxArgs = ({
  program,
  os,
  readOnly,
  write,
  read,
  deny,
  cwd,
  tmp,
}: LocalSandboxArgsOptions): ReadonlyArray<string> => [
  program,
  "sandbox",
  "run",
  ...(readOnly ? ["--read-only"] : []),
  ...(os !== "windows" ? ["--home-secrets"] : []),
  ...uniqueSorted(write).flatMap((folder) => ["--write", folder]),
  ...uniqueSorted(read).flatMap((folder) => ["--read", folder]),
  ...uniqueSorted(deny).flatMap((folder) => ["--deny", folder]),
  ...(cwd === undefined || cwd === "" ? [] : ["--cwd", cwd]),
  ...(tmp === undefined || tmp === "" || readOnly ? [] : ["--tmp", tmp]),
  "--",
];

/** Note appended to a local-mode command when the OS sandbox fell back due to a missing platform prerequisite. */
export const withoutLocalSandboxNote = (reason: string): string => `(Ran without OS sandbox: ${reason}.)`;

/** Runs local-mode commands through `crates/sandbox` via the bundled `loft` CLI program. */
export class LocalSandbox extends Context.Service<
  LocalSandbox,
  {
    /** Whether Loft is running in local-mode (`LOFT_SERVICE_DIR` is set), where normal local commands are sandboxed. */
    readonly isLocalMode: boolean;
    /** Builds the `loft sandbox run` prefix for a `Local` environment, or explains why the OS sandbox isn't available. */
    readonly command: (
      environment: Environment,
      request: LocalSandboxRequest,
    ) => Effect.Effect<LocalSandboxOutcome, EnvironmentUnavailable>;
  }
>()("@loft/server/environments/LocalSandbox") {}
