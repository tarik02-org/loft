import { EnvironmentUnavailable } from "@loft/domain/Environment";
import * as ErrorText from "@loft/utils/ErrorText";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { printedText, runToEnd } from "./EnvironmentProvider.ts";
import { Environments } from "./Environments.ts";
import type { HarnessMaker } from "./HarnessMaker.ts";
import type { HarnessLook, HarnessPlace } from "./Harnesses.ts";
import { SetupFailed } from "./Setup.ts";

/**
 * The folder is one that a person has named, and may have anything in it. So Loft puts a mark into each folder that it
 * makes among the programs, looks at no other, and takes away only files of its own by their names: a folder in which
 * somebody has put something else stays, with that.
 */
const MARK = ".loft";

/**
 * Makes the folders, and prints three lines: the folder, where the program is or nothing if it is not there, and what
 * the machine is. Other versions go once no process has them, unless this one is only tried: the first word of a process is the path that it was started by.
 */
const FIND = String.raw`
folder=$1 version=$2 program=$3 tried=$4
shift 4
full() { case $1 in "~"|"~/"*) printf '%s' "$HOME${"$"}{1#"~"}";; *) printf '%s' "$1";; esac; }
folder=$(full "$folder")
umask 077
for part; do mkdir -p "$folder/$part" || exit 1; done
if [ -n "$version" ]; then
  file=$program own=$folder/programs/$version
  program=$own/$file
  [ -f "$own/${MARK}" ] || program=
  if [ -x "$program" ] && [ -z "$tried" ]; then
    for one in "$folder"/programs/*/; do
      one=${"$"}{one%/}
      [ "$one" != "$own" ] && [ -f "$one/${MARK}" ] || continue
      running=$(ps -A -o args= 2>/dev/null) || break
      case $running in *"$one/"*) continue;; esac
      rm -f "$one/$file" "$one/${MARK}" && rmdir "$one" 2>/dev/null
    done
  fi
else
  program=$(full "$program")
fi
[ -x "$program" ] || program=
libc=
for one in /lib/ld-musl-*; do [ -e "$one" ] && libc=musl; done
printf '%s\n%s\n%s\n' "$folder" "$program" "$(uname -s) $(uname -m) $libc"
`;

/**
 * Has one version of the program in a folder of its own, whole or not at all. The archive comes by `curl`, or else from its
 * input. Prints how much there is of it, as `got 1000`, and `size 5000` where that is known. Ends with 3 where it cannot
 * get it by itself, and with 4 if it is not what was wanted. Without a path inside of it, it is the program itself.
 * For a Mac it may be a zip, which the `tar` of macOS reads and GNU's doesn't.
 */
const BRING = String.raw`
folder=$1 version=$2 file=$3 inside=$4 bits=$5 sum=$6 room=$7 url=$8
programs=$folder/programs own=$folder/programs/$version
if [ -e "$own" ] && [ ! -f "$own/${MARK}" ]; then
  echo "There is something else at $own." >&2
  exit 1
fi
umask 077
mkdir -p "$programs" || exit 1
unfinished() { rm -f "$1/archive" "$1/said" "$1/$file" "$1/${MARK}"; rmdir "$1" 2>/dev/null; }
find "$programs" -maxdepth 1 -type d -name '.loft-new-*' -mmin +1440 2>/dev/null | while read -r one; do
  [ -f "$one/${MARK}" ] && unfinished "$one"
done
free=$(df -Pk "$programs" 2>/dev/null | awk 'NR == 2 { print $4 }')
if [ "${"$"}{free:-$room}" -lt "$room" ]; then
  echo "It needs $((room / 1024)) MB of room, and there are $((free / 1024)) MB." >&2
  exit 1
fi
new=$(mktemp -d "$programs/.loft-new-XXXXXX") || exit 1
trap 'unfinished "$new"' EXIT
trap 'exit 1' HUP INT TERM
echo "Loft has made this folder, and takes it away again." > "$new/${MARK}" && : > "$new/archive" || exit 1
if [ -n "$url" ]; then
  command -v curl > /dev/null || exit 3
  size=$(curl -fsSLI --max-time 20 "$url" 2>/dev/null | tr -d '\r' | awk 'tolower($1) == "content-length:" { n = $2 } END { print n }')
  echo "size ${"$"}{size:-0}"
  curl -fsSL --connect-timeout 20 --speed-limit 1000 --speed-time 60 -o "$new/archive" "$url" 2> "$new/said" &
else
  exec 3<&0
  cat <&3 > "$new/archive" 2> "$new/said" &
fi
work=$!
while kill -0 "$work" 2>/dev/null; do
  echo "got $(($(wc -c < "$new/archive")))"
  sleep 1
done
if ! wait "$work"; then
  cat "$new/said" >&2
  [ -n "$url" ] && exit 3
  exit 1
fi
if command -v "sha${"$"}{bits}sum" > /dev/null; then is=$("sha${"$"}{bits}sum" < "$new/archive")
elif command -v shasum > /dev/null; then is=$(shasum -a "$bits" < "$new/archive")
else is=$(openssl dgst "-sha$bits" -r < "$new/archive"); fi
[ "${"$"}{is%% *}" = "$sum" ] || exit 4
tar=tar
[ "$(uname -s)" = Darwin ] && tar=/usr/bin/tar
if [ -n "$inside" ]; then "$tar" -xOf "$new/archive" "$inside" > "$new/$file"; else mv "$new/archive" "$new/$file"; fi || exit 1
chmod 755 "$new/$file" || exit 1
rm -f "$new/archive" "$new/said"
if [ -e "$own" ]; then mv "$new/$file" "$own/$file"; else mv "$new" "$own"; fi
`;

const TIME_TO_ANSWER = Duration.seconds(30);
const LONGEST_WAY = Duration.minutes(30);
/** So much of an archive may be on its way through Loft, as the host tells only every second how far it is. */
const ON_ITS_WAY = 32 * 1024 * 1024;

/** A harness on its host, with full paths. */
export interface FoundHarness {
  readonly folder: string;
  readonly program: string;
}

/** One version of the program for one sort of machine, as its maker has published it: an archive that `tar` can read there. */
export interface HarnessBuild {
  readonly url: string;
  /** For people: who gives it. */
  readonly from: string;
  /** Of the archive: which one, and that in hex. */
  readonly sum: readonly ["256" | "512", string];
  /** Where the program is in it. */
  readonly inside: string;
}

/** The version that Loft brings, as the plugin was made with it. */
export interface HarnessRelease {
  /** As people know the program: `Claude Code`. */
  readonly name: string;
  readonly version: string;
  /** What the program is called. */
  readonly file: string;
  /** How much room it takes there until it is unpacked, in bytes. */
  readonly room: number;
  /** For `linux-x64`, `linux-arm64-musl`, `darwin-arm64` and so on; nothing if there is none. Asked each time. */
  readonly buildFor: (platform: string) => Effect.Effect<HarnessBuild | undefined>;
  /** Who has others, for a person who wants a newer one all the same. */
  readonly maker?: HarnessMaker;
}

/** What the program said. */
export interface SaidThere {
  readonly exitCode: number;
  readonly text: string;
  /** What it printed of its troubles. */
  readonly troubles: string;
}

type Whereabouts =
  | { readonly _tag: "There"; readonly found: FoundHarness }
  | { readonly _tag: "Elsewhere"; readonly state: HarnessLook["state"] };

/** Something that is brought to a host now, for all who wait for it. */
interface Bringing {
  /** How much of it has come, from 0 to 1. */
  part: number;
  readonly done: Deferred.Deferred<void, SetupFailed | EnvironmentUnavailable>;
}

type Asked =
  | { readonly _tag: "There"; readonly found: FoundHarness }
  | { readonly _tag: "Missing" }
  | { readonly _tag: "Coming"; readonly bringing: Bringing };

const SYSTEMS: Readonly<Record<string, string>> = { Linux: "linux", Darwin: "darwin" };
const MACHINES: Readonly<Record<string, string>> = { x86_64: "x64", amd64: "x64", aarch64: "arm64", arm64: "arm64" };
/** By what `uname` and the C library say. */
export const platformIn = (said: string): string | undefined => {
  const [system = "", machine = "", libc = ""] = said.split(" ");
  const names = [SYSTEMS[system], MACHINES[machine]];
  return names.includes(undefined) ? undefined : [...names, ...(libc === "" ? [] : [libc])].join("-");
};

const failed = (detail: string) => new SetupFailed({ detail });
const keyOf = ({ environment, folder, version = "" }: HarnessPlace) => `${environment.id} ${folder} ${version}`;
const NUMBERS = /^\d+(?:\.\d+)+$/;

/** Writes it as fast as the host takes it. */
const feeding =
  (bytes: Stream.Stream<Uint8Array, SetupFailed>) =>
  (write: (some: Uint8Array) => Effect.Effect<void>, got: () => number) => {
    let sent = 0;
    return Stream.runForEach(bytes, (some) =>
      Effect.gen(function* () {
        while (sent - got() > ON_ITS_WAY) {
          yield* Effect.sleep("200 millis");
        }
        sent += some.length;
        yield* write(some);
      }),
    );
  };

/** What is the same for all plugins that work with a program which somebody signed in to: its folder, and the program. */
export const makeHarnessHome = Effect.fn("makeHarnessHome")(function* (
  release: HarnessRelease,
  /** Folders inside of its own. */
  parts: ReadonlyArray<string>,
) {
  const { open } = yield* Environments;
  const http = yield* HttpClient.HttpClient;
  const { maker } = release;
  const versionOf = ({ version = release.version }: Pick<HarnessPlace, "version">) => version;
  const scope = yield* Effect.scope;
  /** By host and folder, until somebody has heard what came of it. */
  const bringings = new Map<string, Bringing>();

  /** Runs something there to its end, for what it prints. */
  const printed = Effect.fnUntraced(function* (
    { environment }: Pick<HarnessPlace, "environment">,
    argv: ReadonlyArray<string>,
    env: Readonly<Record<string, string>> = {},
    /** What it reads; nothing without it. */
    input?: string,
  ) {
    const [out, err] = [printedText({ most: 100_000 }), printedText({ most: 1000, from: "end" })];
    const exitCode = yield* runToEnd(open(environment, { argv, env }, { stdout: out.take, stderr: err.take }), {
      input: input === undefined ? undefined : new TextEncoder().encode(input),
      timeout: TIME_TO_ANSWER,
      late: (time) =>
        new EnvironmentUnavailable({
          environment: environment.name,
          reason: { _tag: "Unreachable" },
          detail: `it gave no answer in ${time}`,
        }),
    });
    return { exitCode, text: out.whole().text, troubles: err.whole().text.trim() } satisfies SaidThere;
  });

  /** Runs the script there, and answers with how it ended. `feed` gives it the archive, as far as it may go by now. */
  const bringBy = Effect.fnUntraced(function* (
    { environment, version }: Pick<HarnessPlace, "environment" | "version">,
    folder: string,
    build: HarnessBuild,
    tell: (got: number, size: number) => void,
    feed?: (write: (bytes: Uint8Array) => Effect.Effect<void>, got: () => number) => Effect.Effect<void, SetupFailed>,
  ) {
    const { file, room } = release;
    const url = feed === undefined ? build.url : "";
    const own = [folder, versionOf({ version }), file, build.inside];
    const argv = sh(BRING, ...own, ...build.sum, `${Math.ceil(room / 1024)}`, url);
    const err = printedText({ most: 1000, from: "end" });
    const decoder = new TextDecoder();
    let [rest, got, size] = ["", 0, 0];
    const program = yield* open(
      environment,
      { argv },
      {
        stdout: (bytes) => {
          const lines = `${rest}${decoder.decode(bytes, { stream: true })}`.split("\n");
          rest = lines.pop() ?? "";
          for (const line of lines) {
            const [word, count] = line.split(" ");
            got = word === "got" ? Number(count) : got;
            size = word === "size" ? Number(count) : size;
          }
          tell(got, size);
        },
        stderr: err.take,
      },
    );
    if (feed !== undefined) {
      yield* feed(program.write, () => got);
    }
    yield* program.closeInput;
    return { exitCode: yield* program.exited, troubles: err.whole().text.trim() };
  }, Effect.scoped);

  /** For a host that cannot reach whoever gives the program, or has nothing to ask with. */
  const throughLoft = Effect.fnUntraced(function* (
    place: HarnessPlace,
    folder: string,
    build: HarnessBuild,
    tell: (got: number, size: number) => void,
  ) {
    const response = yield* http.get(build.url).pipe(
      Effect.catchTag("HttpClientError", () => failed(`${build.from} can't be reached.`)),
      Effect.flatMap(
        HttpClientResponse.matchStatus({
          200: (answer) => Effect.succeed(answer),
          orElse: ({ status }) =>
            Effect.fail(failed(`${build.from} answered ${status} when it was asked for ${release.name}.`)),
        }),
      ),
    );
    const size = Number(response.headers["content-length"] ?? 0);
    const bytes = response.stream.pipe(
      Stream.catchTag("HttpClientError", () => Stream.fail(failed(`${build.from} stopped in the middle.`))),
    );
    return yield* bringBy(
      place,
      folder,
      build,
      (got) => {
        tell(got, size);
      },
      feeding(bytes),
    );
  });

  /** One that Loft gets itself: that is the first half of the way, and to the host the other one. */
  const givenByLoft = Effect.fnUntraced(function* (
    place: HarnessPlace,
    folder: string,
    given: NonNullable<HarnessPlace["given"]>,
    bringing: Bringing,
  ) {
    const { bytes, size, sha256 } = yield* given(release.file, (part) => {
      bringing.part = part / 2;
    });
    const build = { url: "", from: "Loft", sum: ["256", sha256], inside: "" } as const;
    const tell = (got: number) => {
      bringing.part = 0.5 + Math.min(got / size, 1) / 2;
    };
    return yield* bringBy(place, folder, build, tell, feeding(bytes));
  }, Effect.scoped);

  const ended = ({ exitCode, troubles }: Pick<SaidThere, "exitCode" | "troubles">) =>
    exitCode === 0
      ? Effect.void
      : failed(
          exitCode === 4
            ? `The download isn't ${release.name}, or it's incomplete.`
            : troubles === ""
              ? `Couldn't install ${release.name} there.`
              : troubles,
        );

  const bring = Effect.fn("HarnessHome.bring")(
    function* (place: HarnessPlace, folder: string, machine: string, bringing: Bringing) {
      const platform = platformIn(machine);
      if (place.given !== undefined) {
        return yield* ended(yield* givenByLoft(place, folder, place.given, bringing));
      }
      const build =
        platform === undefined
          ? undefined
          : place.version === undefined || maker === undefined
            ? yield* release.buildFor(platform)
            : yield* Effect.provideService(maker.buildFor(place.version, platform), HttpClient.HttpClient, http);
      if (build === undefined) {
        const what = place.version === undefined ? release.name : `${release.name} ${place.version}`;
        return yield* failed(`${what} isn't available for this system (${machine.trim()}).`);
      }
      const tell = (got: number, size: number) => {
        bringing.part = size > 0 ? Math.min(got / size, 1) : 0;
      };
      const first = yield* bringBy(place, folder, build, tell);
      return yield* ended(first.exitCode === 3 ? yield* throughLoft(place, folder, build, tell) : first);
    },
    Effect.timeoutOrElse({ duration: LONGEST_WAY, orElse: () => Effect.fail(failed("The download took too long.")) }),
  );

  /** Finds it now. Nothing is brought for that. */
  const find = Effect.fnUntraced(function* (place: HarnessPlace) {
    const [version, program] = place.program === null ? [versionOf(place), release.file] : ["", place.program];
    const { exitCode, text, troubles } = yield* printed(
      place,
      sh(FIND, place.folder, version, program, place.isTried === true ? "tried" : "", ...parts),
    );
    const [folder = "", at = "", machine = ""] = text.split("\n");
    if (exitCode !== 0) {
      return yield* failed(troubles === "" ? "Couldn't create its folder." : troubles);
    }
    return { folder, program: at === "" ? undefined : at, machine };
  });

  /** The program, or that it is on its way: whoever asks first has it brought. */
  const begin = Effect.fnUntraced(function* (
    place: HarnessPlace,
  ): Effect.fn.Return<Asked, EnvironmentUnavailable | SetupFailed> {
    const { folder, program, machine } = yield* find(place);
    if (program !== undefined) {
      return { _tag: "There", found: { folder, program } };
    }
    if (place.program !== null) {
      return { _tag: "Missing" };
    }
    // Somebody else may have asked meanwhile.
    const other = bringings.get(keyOf(place));
    if (other !== undefined) {
      return { _tag: "Coming", bringing: other };
    }
    const bringing: Bringing = { part: 0, done: Deferred.makeUnsafe() };
    bringings.set(keyOf(place), bringing);
    yield* bring(place, folder, machine, bringing).pipe(
      Effect.catchDefect((defect) => Effect.fail(failed(ErrorText.of(defect)))),
      Effect.onExit((exit) => Deferred.done(bringing.done, Exit.asVoid(exit))),
      Effect.tapError((error) => Effect.logWarning("A program was not brought to a host", { error })),
      Effect.ignore,
      Effect.forkIn(scope),
    );
    return { _tag: "Coming", bringing };
  });
  const now = (place: HarnessPlace): Effect.Effect<Asked, EnvironmentUnavailable | SetupFailed> =>
    Effect.suspend(() => {
      const bringing = bringings.get(keyOf(place));
      return bringing === undefined || place.program !== null
        ? begin(place)
        : Effect.succeed({ _tag: "Coming", bringing });
    });
  const heard = (place: HarnessPlace, bringing: Bringing) =>
    Effect.sync(() => {
      if (bringings.get(keyOf(place)) === bringing) {
        bringings.delete(keyOf(place));
      }
    });

  return {
    printed,
    /** Where the program is, once it is there. */
    ready: Effect.fnUntraced(function* (
      place: HarnessPlace,
    ): Effect.fn.Return<FoundHarness, EnvironmentUnavailable | SetupFailed> {
      for (;;) {
        const one = yield* now(place);
        if (one._tag === "There") {
          return one.found;
        }
        if (one._tag === "Missing") {
          return yield* failed(`${release.name} doesn't exist at ${place.program}.`);
        }
        yield* Effect.ensuring(Deferred.await(one.bringing.done), heard(place, one.bringing));
      }
    }),
    /** The same without waiting, for a person to see. */
    whereabouts: Effect.fnUntraced(function* (
      place: HarnessPlace,
    ): Effect.fn.Return<Whereabouts, EnvironmentUnavailable> {
      for (;;) {
        const one = yield* Effect.catchTag(now(place), "SetupFailed", ({ detail }) =>
          Effect.succeed({ _tag: "Failed", detail } as const),
        );
        if (one._tag === "There") {
          return one;
        }
        if (one._tag !== "Coming") {
          return { _tag: "Elsewhere", state: one };
        }
        const over = yield* Deferred.poll(one.bringing.done);
        if (Option.isNone(over)) {
          return { _tag: "Elsewhere", state: { _tag: "Getting", part: one.bringing.part } };
        }
        yield* heard(place, one.bringing);
        const failure = yield* over.value.pipe(
          Effect.as(undefined),
          Effect.catchTag("SetupFailed", ({ detail }) => Effect.succeed({ _tag: "Failed", detail } as const)),
        );
        if (failure !== undefined) {
          return { _tag: "Elsewhere", state: failure };
        }
      }
    }),
    /** Where it will be, for a line that a person types: `~` stays what it is. */
    programOf: ({ folder, program, version }: Pick<HarnessPlace, "folder" | "program" | "version">): string =>
      program ?? `${folder}/programs/${versionOf({ version })}/${release.file}`,
    /** The newest version that its maker has. */
    newest:
      maker === undefined
        ? undefined
        : maker.newest.pipe(
            Effect.provideService(HttpClient.HttpClient, http),
            // It becomes a part of paths and addresses.
            Effect.filterOrFail(
              (one) => NUMBERS.test(typeof one === "string" ? one : one.tag),
              () => failed(`The newest version of ${release.name} has a name that Loft doesn't know.`),
            ),
          ),
  };
});
export type HarnessHome = Effect.Success<ReturnType<typeof makeHarnessHome>>;

/** Runs a POSIX shell snippet with positional arguments (`$1`, `$2`, …). */
export const sh = (script: string, ...args: ReadonlyArray<string>): ReadonlyArray<string> => [
  "sh",
  "-c",
  script,
  "sh",
  ...args,
];

/** The folder of one session in a harness's home. */
export const workDirectoryOf = (folder: string, session: string): string => `${folder}/work/${session}`;

/** Whether a version, as `2.1.9`, comes before another one. */
export const isOlder = (version: string, least: string): boolean => {
  const [own, other] = [version, least].map((one) => one.split(".").map(Number));
  const at = (other ?? []).findIndex((part, index) => part !== own?.[index]);
  return at !== -1 && (own?.[at] ?? 0) < (other?.[at] ?? 0);
};

/** Reads the version from `--version` output, or answers with the `Failed` / `TooOld` state. */
export const checkVersion = (
  { text, troubles, exitCode }: Pick<SaidThere, "text" | "troubles" | "exitCode">,
  least: string,
): string | Extract<HarnessLook["state"], { readonly _tag: "Failed" | "TooOld" }> => {
  const version = /\d+(?:\.\d+)+/.exec(text)?.[0];
  if (version === undefined) {
    return { _tag: "Failed", detail: troubles === "" ? `It ended with ${exitCode}.` : troubles };
  }
  return isOlder(version, least) ? { _tag: "TooOld", version, least } : version;
};
