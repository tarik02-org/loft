import PORTS from "./ports.sh" with { type: "text" };

/** A port that a program listens on, so that others on its machine can connect to it. */
interface Listener {
  readonly port: number;
  /** None if the system does not say, as for programs of another user. */
  readonly pid: number | undefined;
  /** What the program is called: `node`. */
  readonly program: string | undefined;
}

interface Processes {
  readonly listeners: ReadonlyArray<Listener>;
  /** Of each process, what started it and the session that it is in, if the system tells. */
  readonly processes: ReadonlyMap<number, { readonly parent: number; readonly session: number | undefined }>;
}

/** Whether whoever connects to the loopback reaches it. An address is there as the machine has it in its memory. */
const isNear = (address: string): boolean =>
  /^0+$/.test(address) ||
  /^.{6}7F$/.test(address) ||
  /^0{24}01000000$/.test(address) ||
  /^0{16}FFFF0000.{6}7F$/.test(address);

/** Prints what `readListening` reads. */
export const LISTENING: ReadonlyArray<string> = ["sh", "-c", PORTS];

/** From the files of Linux: sockets that listen, whose sockets are whose, and what each process is. */
function readLinux([sockets = "", files = "", stats = "", commands = ""]: ReadonlyArray<string>): Processes {
  const owners = new Map<string, number>();
  let reading: number | undefined;
  for (const line of files.split("\n")) {
    const folder = /^\/proc\/(\d+)\/fd:$/.exec(line)?.[1];
    const socket = /socket:\[(\d+)\]/.exec(line)?.[1];
    if (folder !== undefined) {
      reading = Number(folder);
    } else if (socket !== undefined && reading !== undefined && !owners.has(socket)) {
      owners.set(socket, reading);
    }
  }
  const processes = new Map<number, { parent: number; session: number }>();
  const names = new Map<number, string>();
  // A name may have anything in it, so its end is the last bracket.
  for (const [, pid, name = "", parent, session] of stats.matchAll(/^(\d+) \((.*)\) \S (\d+) -?\d+ (-?\d+)/gm)) {
    processes.set(Number(pid), { parent: Number(parent), session: Number(session) });
    names.set(Number(pid), name);
  }
  // A program may call its threads as it likes, and the first of them stands for it. So what was called counts more.
  // Some have none, such as one that has ended, and what comes behind that is of the next process.
  for (const [, pid, called = ""] of commands.matchAll(/==> \/proc\/(\d+)\/cmdline <==\n([^\0\n]+)\0/g)) {
    names.set(Number(pid), called.slice(called.lastIndexOf("/") + 1));
  }
  const listeners = sockets.split("\n").flatMap((line): ReadonlyArray<Listener> => {
    const [, local = "", , state, , , , , , inode = ""] = line.trim().split(/\s+/);
    const [address = "", port = ""] = local.split(":");
    const pid = owners.get(inode);
    return state === "0A" && isNear(address)
      ? [{ port: Number.parseInt(port, 16), pid, program: pid === undefined ? undefined : names.get(pid) }]
      : [];
  });
  return { listeners, processes };
}

/** From what `lsof -Fpcn` prints, a line for each thing it knows, and from `ps`, which has no sessions here. */
function readOther([files = "", list = ""]: ReadonlyArray<string>): Processes {
  const listeners: Array<Listener> = [];
  let [pid, program]: [number | undefined, string | undefined] = [undefined, undefined];
  for (const line of files.split("\n")) {
    const said = line.slice(1);
    const port = /^n(?:\*|127\.[0-9.]+|\[::1?\]):(\d+)$/.exec(line)?.[1];
    if (line.startsWith("p")) {
      pid = Number(said);
    } else if (line.startsWith("c")) {
      program = said;
    } else if (port !== undefined) {
      listeners.push({ port: Number(port), pid, program });
    }
  }
  const processes = new Map(
    Array.from(
      list.matchAll(/^ *(\d+) +(\d+) *$/gm),
      ([, id, parent]) => [Number(id), { parent: Number(parent), session: undefined }] as const,
    ),
  );
  return { listeners, processes };
}

/** What `LISTENING` has printed. */
export function readListening(printed: string): Processes {
  const [system, ...parts] = printed.split(/^---\n/m);
  const { listeners, processes } = system === "linux\n" ? readLinux(parts) : readOther(parts);
  // One that listens on both kinds of addresses is there twice.
  const each = new Map(
    listeners
      .toSorted((one, two) => Number(two.pid === undefined) - Number(one.pid === undefined))
      .map((one) => [one.port, one]),
  );
  return { listeners: [...each.values()].toSorted((one, two) => one.port - two.port), processes };
}

/** Whether a process is one of these, or was started by one, however far back. A session outlives what began it. */
export function isUnder(
  { processes }: Pick<Processes, "processes">,
  pid: number | undefined,
  roots: ReadonlySet<number>,
): boolean {
  const seen = new Set<number>();
  for (let at = pid; at !== undefined && at > 1 && !seen.has(at); at = processes.get(at)?.parent) {
    const { session } = processes.get(at) ?? {};
    if (roots.has(at) || (session !== undefined && roots.has(session))) {
      return true;
    }
    seen.add(at);
  }
  return false;
}
