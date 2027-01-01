import type * as Environment from "@loft/domain/Environment";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import type { Given } from "../credentials/given.ts";
import { EnvironmentFiles } from "../environments/EnvironmentFiles.ts";
import { EnvironmentPrograms } from "../environments/EnvironmentPrograms.ts";
import type { Printed } from "../environments/EnvironmentPrograms.ts";
import { unavailable } from "../environments/failures.ts";
import { KeyForwarding } from "../environments/KeyForwarding.ts";

const ASKED = { cwd: "~", timeout: Duration.seconds(30), maxSize: 4096 };

type GpgHome = NonNullable<Given["gpgHome"]>;

const homeIn = (folder: string) => `${folder}/home`;
/** Where `gpg` often is, though the programs are not all on the path without a login. */
const oftenIn = (home: string, user: string) => [
  "/usr/local/bin",
  "/opt/homebrew/bin",
  `${home}/.nix-profile/bin`,
  "/run/current-system/sw/bin",
  `/etc/profiles/per-user/${user}/bin`,
];
/** In one go, as whoever ran the command waits for it. */
const CLEARING = [
  `PATH="$PATH:${oftenIn("$HOME", "$USER").join(":")}"`,
  'socket=$(gpgconf --list-dirs agent-socket) && [ -n "$socket" ] && rm -f "$socket"',
  "gpgconf --remove-socketdir",
].join("\n");
/** What a program has printed that ended well; nothing otherwise. */
const lineOf = ({ exitCode, text }: Printed) => (exitCode === 0 ? text.trim() : "");

/** Homes for `gpg` in environments, each for one command: what is in it are public keys, and the way to our agent. */
export const makeGpgHomes = Effect.fn("makeGpgHomes")(function* () {
  const programs = yield* EnvironmentPrograms;
  const files = yield* EnvironmentFiles;
  const forwarding = yield* KeyForwarding;

  /** How `gpg` is run with a home of ours, and where the person has their own. */
  const lookAround = Effect.fnUntraced(function* (environment: Environment.Environment, folder: string) {
    const [path, user = "", home = "", theirs] = yield* Effect.forEach(
      ["PATH", "USER", "HOME", "GNUPGHOME"] as const,
      (name) => Effect.map(programs.print(environment, ["printenv", name], ASKED), lineOf),
      { concurrency: "unbounded" },
    );
    const env = {
      PATH: [path, ...oftenIn(home, user)].join(":"),
      GNUPGHOME: homeIn(folder),
    };
    return {
      theirs: theirs === "" ? `${home}/.gnupg` : theirs,
      run: (argv: ReadonlyArray<string>, input = "") => programs.print(environment, argv, { ...ASKED, env, input }),
    };
  });

  const make = Effect.fnUntraced(function* (
    environment: Environment.Environment,
    folder: string,
    keys: ReadonlyArray<{ readonly publicKey: string; readonly fingerprint: string }>,
  ) {
    const home = homeIn(folder);
    const { theirs, run } = yield* lookAround(environment, folder);
    const must = Effect.fnUntraced(function* (argv: ReadonlyArray<string>, input?: string) {
      const { exitCode, text, error } = yield* run(argv, input);
      return exitCode === 0
        ? text.trim()
        : yield* unavailable(
            environment,
            "Unreachable",
            `commands there cannot be given GPG keys: ${error.trim().slice(-300)}`,
          );
    });
    const isThere = (path: string) => Effect.map(files.entry(environment, path), (entry) => entry !== undefined);

    yield* must(["mkdir", "-m", "700", home]);
    // The person's own home is only read: their public keys are looked up where they are, and what they trust is copied.
    const ring = yield* Effect.findFirst([`${theirs}/pubring.kbx`, `${theirs}/pubring.gpg`], isThere);
    const lines = ["no-autostart", ...(ring._tag === "Some" ? [`keyring ${ring.value}`] : [])];
    yield* forwarding.write(environment, `${home}/gpg.conf`, `${lines.join("\n")}\n`);
    if (ring._tag === "Some" && (yield* isThere(`${theirs}/trustdb.gpg`))) {
      yield* run(["cp", `${theirs}/trustdb.gpg`, `${home}/`]);
    }
    yield* must(["gpg", "--batch", "--quiet", "--import"], keys.map(({ publicKey }) => publicKey).join("\n"));
    const trusted = keys.map(({ fingerprint }) => `${fingerprint}:6:\n`).join("");
    yield* run(["gpg", "--batch", "--quiet", "--import-ownertrust"], trusted);
    // On Linux `gpg` looks for its agent elsewhere than in such a home, so it finds a word there about where ours is.
    yield* run(["gpgconf", "--create-socketdir"]);
    const [socket, said] = yield* Effect.all(
      [must(["gpgconf", "--list-dirs", "agent-socket"]), must(["gpg", "--version"])],
      { concurrency: 2 },
    );
    const redirect = `%Assuan%\nsocket=${folder}/agent.sock\n`;
    yield* forwarding.write(environment, socket, redirect);
    // Inside a sandbox that masks `/run`, `gpg` looks for `S.gpg-agent` directly in `GNUPGHOME`.
    const inHome = `${home}/S.gpg-agent`;
    if (environment.target._tag === "Local" && socket !== inHome) {
      yield* forwarding.write(environment, inHome, redirect);
    }
    const [, version] = /^gpg .*?(\d+(?:\.\d+)+)/m.exec(said) ?? [];
    return version === undefined
      ? yield* unavailable(environment, "Unreachable", "commands there cannot be given GPG keys: gpg has no version")
      : ({ home, version } satisfies GpgHome);
  });

  return {
    make: (...asked: Parameters<typeof make>) =>
      Effect.catchTag(make(...asked), "FileFailed", ({ message }) =>
        Effect.fail(unavailable(asked[0], "Unreachable", message)),
      ),
    /** Takes away what is outside of the folder. */
    clear: (environment: Environment.Environment, folder: string) =>
      programs.print(environment, ["sh", "-c", CLEARING], { ...ASKED, env: { GNUPGHOME: homeIn(folder) } }),
  };
});
