import type { SetupFailed } from "@loft/plugin/server/Setup";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { SupportPrograms } from "./SupportPrograms.ts";

/** The programs that Loft gives out for other machines, which then call it. By what `uname -sm` says, the file for it.
 * Windows has no such word: that is ours, and it gets a script of its own. */
export const PROGRAMS = {
  loft: {
    title: "Loft Link",
    files: {
      "Linux x86_64": "loft-cli-linux-x64",
      "Linux aarch64": "loft-cli-linux-arm64",
      "Darwin arm64": "loft-cli-macos-arm64",
      "Darwin x86_64": "loft-cli-macos-x64",
      "Windows x86_64": "loft-cli-windows-x64.exe",
    },
  },
  "loft-microsandbox": {
    title: "Loft Microsandbox",
    files: {
      "Linux x86_64": "loft-microsandbox-linux-x64",
      "Linux aarch64": "loft-microsandbox-linux-arm64",
      "Darwin arm64": "loft-microsandbox-macos-arm64",
      "Windows x86_64": "loft-microsandbox-windows-x64.exe",
    },
  },
} as const satisfies Readonly<
  Record<string, { readonly title: string; readonly files: Readonly<Record<string, string>> }>
>;
export type ProgramName = keyof typeof PROGRAMS;
export const isProgram = (name: string): name is ProgramName => Object.hasOwn(PROGRAMS, name);

const filesOf = (program: ProgramName): ReadonlyArray<string> => Object.values(PROGRAMS[program].files);
const NAMES = Object.keys(PROGRAMS).filter(isProgram);

/** What stands beside the files of each program and says which version they are. */
const VERSIONS: Readonly<Record<ProgramName, string>> = {
  loft: "loft-cli.version",
  "loft-microsandbox": "loft-microsandbox.version",
};
/** Of each file. */
const SIGNATURE = ".sig";
/** What the program itself asks for, to know whether there is a newer one: `crates/cli/src/update.rs`. */
const ABOUT = "loft-cli.json";
const encodeAbout = Schema.encodeEffect(
  Schema.fromJsonString(
    Schema.Struct({ version: Schema.NullOr(Schema.String), files: Schema.Record(Schema.String, Schema.String) }),
  ),
);

interface Computer {
  readonly system: string;
  readonly arch: string;
}
/** As a computer names itself, in the words of `uname -sm`. */
const SYSTEMS: ReadonlyMap<string, string> = new Map([
  ["linux", "Linux"],
  ["macos", "Darwin"],
  ["windows", "Windows"],
]);
const fileFor = (program: ProgramName, { system, arch }: Computer) => {
  const files: ReadonlyMap<string, string> = new Map(Object.entries(PROGRAMS[program].files));
  const name = SYSTEMS.get(system);
  // One for Windows runs on each of its processors, and calls itself by the one that it is for.
  return files.get(`${name} ${name === "Darwin" && arch === "aarch64" ? "arm64" : arch}`);
};

/** A program for one system, with a signature by a key of Loft. */
export interface SignedProgram {
  /** The name that it is given out by. */
  readonly file: string;
  readonly sha256: string;
  readonly signature: string;
  /** Fails if it did not come along with this Loft, and can't be got now. */
  readonly bytes: Effect.Effect<Uint8Array, SetupFailed>;
}

/** These, as far as this Loft was built with them: `LOFT_LINK_DIR` has the files, or says which ones a release has. */
export class ProgramFiles extends Context.Service<
  ProgramFiles,
  {
    /** All of a program with their SHA-256, or nothing: a command that works on some machines alone would be worse than none. */
    readonly hashes: (program: ProgramName) => Effect.Effect<ReadonlyMap<string, string> | undefined>;
    /** Nothing where nobody has written it down, as in a checkout. */
    readonly version: (program: ProgramName) => Effect.Effect<string | undefined>;
    /** The one for such a computer, if it is signed. */
    readonly signed: (program: ProgramName, computer: Computer) => Effect.Effect<SignedProgram | undefined>;
    readonly read: (name: string) => Effect.Effect<Uint8Array | undefined, SetupFailed>;
    /** Runnable path of this program for the server's own host, or nothing if there is none for it. */
    readonly local: (program: ProgramName, computer: Computer) => Effect.Effect<string | undefined, SetupFailed>;
    /** Has the one for such a computer be here. Nothing happens if there is none. */
    readonly ready: (program: ProgramName, computer: Computer) => Effect.Effect<void, SetupFailed>;
    /** The same before somebody needs it, and waits for nothing. */
    readonly ahead: (program: ProgramName, computer: Computer) => Effect.Effect<void>;
  }
>()("@loft/server/environments/ProgramFiles") {}

export const makeProgramFiles = Effect.fn("makeProgramFiles")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const support = yield* SupportPrograms;
  const folder = yield* Config.option(Config.String("LOFT_LINK_DIR"));
  const names = new Set(NAMES.flatMap(filesOf));

  const hashes = Effect.fn("ProgramFiles.hashes")(function* (program: ProgramName) {
    const found = new Map<string, string>();
    for (const name of filesOf(program)) {
      const hash = yield* support.sha256(name);
      if (hash === undefined) {
        return undefined;
      }
      found.set(name, hash);
    }
    return found;
  });

  const bytesOf = Effect.fnUntraced(function* (name: string) {
    return yield* Effect.orDie(fs.readFile(yield* support.path(name)));
  });
  /** What stands beside the programs comes along with every Loft that has any. */
  const beside = (name: string) =>
    Option.isNone(folder)
      ? Effect.undefined
      : Effect.orElseSucceed(fs.readFile(path.join(folder.value, name)), () => undefined);
  const textOf = (name: string) =>
    Effect.map(beside(name), (bytes) => (bytes === undefined ? undefined : new TextDecoder().decode(bytes).trim()));
  const versions = {
    loft: yield* Effect.cached(textOf(VERSIONS.loft)),
    "loft-microsandbox": yield* Effect.cached(textOf(VERSIONS["loft-microsandbox"])),
  };
  const version = (program: ProgramName) => versions[program];
  const about = Effect.gen(function* () {
    const all = yield* hashes("loft");
    if (all === undefined) {
      return undefined;
    }
    const said = { version: (yield* versions.loft) ?? null, files: Object.fromEntries(all) };
    return new TextEncoder().encode(yield* Effect.orDie(encodeAbout(said)));
  });

  const signed = Effect.fn("ProgramFiles.signed")(function* (program: ProgramName, computer: Computer) {
    const name = fileFor(program, computer);
    const sha256 = name === undefined ? undefined : (yield* hashes(program))?.get(name);
    const signature = name === undefined ? undefined : yield* textOf(`${name}${SIGNATURE}`);
    return name === undefined || sha256 === undefined || signature === undefined
      ? undefined
      : { file: name, sha256, signature: `${signature}\n`, bytes: bytesOf(name) };
  });

  const read = Effect.fn("ProgramFiles.read")(function* (name: string) {
    if (name === ABOUT) {
      return yield* about;
    }
    if (name.endsWith(SIGNATURE) && names.has(name.slice(0, -SIGNATURE.length))) {
      return yield* beside(name);
    }
    return names.has(name) && (yield* support.sha256(name)) !== undefined ? yield* bytesOf(name) : undefined;
  });

  const local = Effect.fn("ProgramFiles.local")(function* (program: ProgramName, computer: Computer) {
    const name = fileFor(program, computer.system === "windows" ? { system: "windows", arch: "x86_64" } : computer);
    if (name === undefined || (yield* support.sha256(name)) === undefined) {
      return undefined;
    }
    const file = yield* support.path(name);
    if (computer.system !== "windows") {
      const isRunnable = () =>
        Effect.orElseSucceed(
          Effect.map(fs.stat(file), ({ mode }) => (mode & 0o111) !== 0),
          () => false,
        );
      if (!(yield* isRunnable())) {
        yield* Effect.ignore(fs.chmod(file, 0o755));
        if (!(yield* isRunnable())) {
          return undefined;
        }
      }
    }
    return file;
  });

  const ready = Effect.fn("ProgramFiles.ready")(function* (program: ProgramName, computer: Computer) {
    const name = fileFor(program, computer);
    if (name !== undefined && (yield* support.sha256(name)) !== undefined) {
      yield* support.path(name);
    }
  });
  const ahead = Effect.fn("ProgramFiles.ahead")(function* (program: ProgramName, computer: Computer) {
    const name = fileFor(program, computer);
    yield* name === undefined ? Effect.void : support.ahead(name);
  });

  return ProgramFiles.of({ hashes, version, signed, read, local, ready, ahead });
});

export const ProgramFilesLive = Layer.effect(ProgramFiles, makeProgramFiles());
