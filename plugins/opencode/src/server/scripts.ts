// What runs on the host beside OpenCode itself, in the shell that every host has. All files are in folders that only Loft
// has: `.loft-server` for the account, and one in `work` for each session, by its ID.

/**
 * Keeps the server for as long as Loft is about: `alive` has when that was last so. Without it, or once it is too old, the
 * server ends. It has left the session of who started it, so it outlives the connection of Loft.
 */
const KEEPER = String.raw`
dir=$1 program=$2 away=$3
# The person has signed in to this one: a key that the machine has for something else is none of its.
unset $(env | grep -oE '^[A-Za-z0-9_]*(KEY|TOKEN|SECRET)[A-Za-z0-9_]*=' | tr -d =)
"$program" serve --hostname 127.0.0.1 --port 0 > "$dir/said" 2>&1 < /dev/null &
server=$!
while kill -0 "$server" 2>/dev/null; do
  if [ ! -s "$dir/port" ]; then
    port=$(sed -n 's/.*listening on http:\/\/127\.0\.0\.1:\([0-9]*\).*/\1/p' "$dir/said" | head -n 1)
    [ -n "$port" ] && echo "$port" > "$dir/port.new" && mv "$dir/port.new" "$dir/port"
  fi
  last=$(cat "$dir/alive" 2>/dev/null) || break
  [ "$(($(date +%s) - ${"$"}{last:-0}))" -gt "$away" ] && break
  if [ -s "$dir/port" ]; then sleep 3; else sleep 0.1; fi
done
rm -f "$dir/port" "$dir/alive" "$dir/program"
kill "$server" 2>/dev/null
for _ in 1 2 3 4 5; do kill -0 "$server" 2>/dev/null || exit 0; sleep 1; done
kill -9 "$server" 2>/dev/null
`;

/**
 * Prints the port of the account's server and the program that it is, and starts one if there is none, or if that one is
 * known not to answer. `pi-env` ends all that a program has started but what is in a session of its own.
 */
const START = String.raw`
dir=$1 program=$2 away=$3 keeper=$4 isDead=$5
umask 077
mkdir -p "$dir" || exit 1
now=$(date +%s) last=$(cat "$dir/alive" 2>/dev/null)
if [ -z "$isDead" ] && [ -s "$dir/port" ] && [ "$((now - ${"$"}{last:-0}))" -le "$away" ]; then
  cat "$dir/port" "$dir/program"
  exit 0
fi
rm -f "$dir/port"
echo "$now" > "$dir/alive.new" && mv "$dir/alive.new" "$dir/alive" && echo "$program" > "$dir/program" || exit 1
own=$(command -v setsid || echo "perl -MPOSIX -e POSIX::setsid();exec@ARGV")
$own sh -c "$keeper" sh "$dir" "$program" "$away" > /dev/null 2>&1 < /dev/null &
for _ in $(seq 1 200); do
  [ -s "$dir/port" ] && cat "$dir/port" "$dir/program" && exit 0
  [ -e "$dir/alive" ] || break
  sleep 0.1
done
tail -n 20 "$dir/said" >&2
exit 1
`;

/** The account's folder may be any that a person has, with a `server` of theirs in it. */
const serverIn = (folder: string): string => `${folder}/.loft-server`;

/** In seconds. An answer that somebody waits for is finished by then, and a call waits so long for Loft to come back. */
const AWAY = 30 * 60;

export const startServer = (folder: string, program: string, isDead: boolean): ReadonlyArray<string> => [
  "sh",
  "-c",
  START,
  "sh",
  serverIn(folder),
  program,
  `${AWAY}`,
  KEEPER,
  isDead ? "yes" : "",
];

/** Says that Loft is about, until it is ended. */
export const beAbout = (folder: string): ReadonlyArray<string> => [
  "sh",
  "-c",
  // By another name first: read while it is empty, it would say that Loft was never here, and the server would end.
  String.raw`while [ -e "$1/alive" ]; do date +%s > "$1/alive.new" && mv "$1/alive.new" "$1/alive"; sleep 20; done`,
  "sh",
  serverIn(folder),
];

/** Ends the server, and waits until it is gone. */
export const endServer = (folder: string): ReadonlyArray<string> => [
  "sh",
  "-c",
  String.raw`rm -f "$1/alive"; for _ in $(seq 1 100); do [ -e "$1/port" ] || exit 0; sleep 0.1; done`,
  "sh",
  serverIn(folder),
];

/** Writes the two files that say how a session works. The instructions come as its input. */
export const configure = (directory: string, config: string): ReadonlyArray<string> => [
  "sh",
  "-c",
  String.raw`umask 077
mkdir -p "$1" && cat > "$1/instructions.new" && printf '%s' "$2" > "$1/opencode.new" || exit 1
mv "$1/instructions.new" "$1/instructions.md" && mv "$1/opencode.new" "$1/opencode.json"`,
  "sh",
  directory,
  config,
];

/** Takes away what Loft has put there for a session, by the names of it. */
export const tidy = (directory: string): ReadonlyArray<string> => [
  "sh",
  "-c",
  String.raw`rm -f "$1/instructions.md" "$1/opencode.json" "$1/in" "$1/out"; rmdir "$1" 2>/dev/null; exit 0`,
  "sh",
  directory,
];
