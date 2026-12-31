import { isOverSsh } from "../Clone.ts";
import type { CloneStep } from "../Clone.ts";

/** What the script ends with if there is something of that name. Git ends with 1, 128 or 129. */
export const TAKEN = 100;
/** The same if there is a file where a folder on the way there would be. */
export const BLOCKED = 101;

/** Adds to what `ssh` is called with there, which may be a program of its own. */
const SSH = `
if [ -n "$LOFT_GIT_SSH" ]; then
  ssh=\${GIT_SSH_COMMAND:-$(git config --get core.sshCommand || echo ssh)}
  export GIT_SSH_COMMAND="$ssh $LOFT_GIT_SSH"
fi
`;

/**
 * Clones `$3` into the folder `$1` by the name `$2`, with the branch `$4`, if one is said, and with the settings that
 * come after them. As the program is killed without a word when the connection is lost, or Loft stops, it has a hidden
 * name until it is whole, and the next try takes that away. That stands in the nearest folder that is there already:
 * those that are missing are made only for what is whole.
 */
const CLONE = `
folder=$1 name=$2 remote=$3 branch=$4
shift 4
whole=$folder/$name
if [ -e "$whole" ] || [ -L "$whole" ]; then
  [ ! -e "$whole/.git" ] || git -C "$whole" config --get remote.origin.url
  exit ${TAKEN}
fi
there=$folder
until [ -e "$there" ] || [ -L "$there" ]; do there=$(dirname -- "$there"); done
if [ ! -d "$there" ]; then
  printf '%s' "$there"
  exit ${BLOCKED}
fi
cd -- "$there" || exit
${SSH}
half=./.$name.loft-clone
rm -rf -- "$half"
git "$@" clone --progress \${branch:+--branch "$branch"} -- "$remote" "$half" && mkdir -p -- "$folder" && mv -- "$half" "$whole"
code=$?
[ "$code" = 0 ] || rm -rf -- "$half"
exit "$code"
`;

const LOGIN = { username: "LOFT_GIT_USERNAME", password: "LOFT_GIT_PASSWORD" } as const;

export interface Login {
  readonly username: string;
  readonly password: string;
}

interface Asking {
  readonly remote: string;
  readonly login: Login | undefined;
  /** The socket there of an agent with the one key to sign in with, in place of those that are there. */
  readonly agent: string | undefined;
}

/** A host that nobody has met there is believed the first time, as Loft's own git does it. */
const BELIEVES = "-o StrictHostKeyChecking=accept-new";
const sshWith = (agent: string | undefined) =>
  agent === undefined
    ? { LOFT_GIT_SSH: BELIEVES }
    : {
        GIT_SSH_COMMAND: `ssh ${BELIEVES} -o BatchMode=yes -o IdentityAgent=${agent} -o IdentitiesOnly=no -o IdentityFile=none`,
      };

/**
 * The settings for one command of git, which writes none of them down. A login is in its variables and nowhere else, and
 * goes to that host only: another one that it leads to gets nothing. All else that the environment has for signing in is
 * set aside for it, as git would hand it what has worked, to keep.
 */
export const settingsFor = ({ remote, login, agent }: Asking) => ({
  settings: [
    // Nobody can stop one whose host says nothing any more.
    "http.lowSpeedLimit=1000",
    "http.lowSpeedTime=60",
    ...(login === undefined
      ? []
      : [
          "credential.helper=",
          `credential.${new URL(remote).origin}.helper=!printf 'username=%s\\npassword=%s\\n' "$${LOGIN.username}" "$${LOGIN.password}";:`,
        ]),
  ].flatMap((setting) => ["-c", setting]),
  env: {
    // How far it is, is read from its words.
    LC_ALL: "C",
    GIT_TERMINAL_PROMPT: "0",
    ...(login === undefined ? {} : { [LOGIN.username]: login.username, [LOGIN.password]: login.password }),
    ...(isOverSsh(remote) ? sshWith(agent) : {}),
  },
});

/** The program that clones. */
export const cloning = ({
  folder,
  name,
  remote,
  branch = "",
  ...asking
}: Asking & { readonly folder: string; readonly name: string; readonly branch: string | undefined }) => {
  const { settings, env } = settingsFor({ remote, ...asking });
  return { argv: ["sh", "-c", CLONE, "sh", folder, name, remote, branch, ...settings], env };
};

/** The program that lists branches, and which one is the main one. */
export const listing = (asking: Asking) => {
  const { settings, env } = settingsFor(asking);
  const list = ["ls-remote", "--quiet", "--symref", "--", asking.remote, "HEAD", `${BRANCHES}*`];
  return { argv: ["sh", "-c", `${SSH}exec git "$@"`, "sh", ...settings, ...list], env };
};

const BRANCHES = "refs/heads/";
const short = (name: string) => (name.startsWith(BRANCHES) ? [name.slice(BRANCHES.length)] : []);
/** What that prints: `ref: refs/heads/main\tHEAD`, then a commit and a name in each line. */
export const branchesIn = (printed: string) => {
  const lines = printed.split("\n").map((line) => line.split("\t"));
  const [main = null] = lines.flatMap(([what = "", name]) =>
    name === "HEAD" && what.startsWith("ref: ") ? short(what.slice("ref: ".length)) : [],
  );
  return { main, branches: lines.flatMap(([, name = ""]) => short(name)) };
};

const STEP = /^(?:remote: )?([A-Z][A-Za-z ]+): +(\d+)%/;
/** What it says on the way, and is no reason for anything. */
const ASIDE =
  /^(?:Cloning into |(?:remote: )?(?:Enumerating|Counting|Compressing|Receiving|Resolving|Updating) |remote: Total |remote: *$|warning: )/;
const MOST_LINES = 5;

/** Reads what git prints, a piece at a time: how far it is, and at the end why it failed. */
export const makeProgress = (tell: (step: Extract<CloneStep, { readonly _tag: "Works" }>) => void) => {
  const decoder = new TextDecoder();
  const said: Array<string> = [];
  let rest = "";
  let last = "";
  const read = (line: string) => {
    const [, what, percent] = STEP.exec(line) ?? [];
    if (what !== undefined && `${what} ${percent}` !== last) {
      last = `${what} ${percent}`;
      tell({ _tag: "Works", what, percent: Number(percent) });
    } else if (what === undefined && line.trim() !== "" && !ASIDE.test(line)) {
      said.push(line.replace(/^(?:fatal|error|remote): */, "").trim());
    }
  };
  return {
    take: (bytes: Uint8Array) => {
      const lines = (rest + decoder.decode(bytes, { stream: true })).split(/[\r\n]+/);
      rest = lines.pop() ?? "";
      lines.forEach(read);
    },
    /** In the words of git, the last ones. */
    why: () => {
      read(rest);
      return said.slice(-MOST_LINES).join("\n").slice(0, 1000);
    },
  };
};

/** Whether `ssh` says that the host lets nobody in with the keys it was shown. */
export const isKeyRefused = (remote: string, said: string): boolean =>
  isOverSsh(remote) && /Permission denied \(|Too many authentication failures/.test(said);

/**
 * Whether git says that the host has no such repository, or shows it to nobody who comes like this. Hosts do not tell the
 * one from the other: some ask for a name to sign in with.
 */
export const isNotFound = (said: string): boolean =>
  /could not read (?:Username|Password) for|Authentication failed for|repository (?:'[^']*' )?not found|project you were looking for could not be found|does not appear to be a git repository|returned error: 403/i.test(
    said,
  );
