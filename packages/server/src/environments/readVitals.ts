import type { Disk, Vitals } from "@loft/domain/Vitals";

import VITALS from "./vitals.sh" with { type: "text" };

/** Prints what `readVitals` reads. The room is asked of the home folder and of these. */
export const measuring = (folders: ReadonlyArray<string>): ReadonlyArray<string> => [
  "sh",
  "-c",
  VITALS,
  "vitals",
  ...folders,
];

const KB = 1024;
const numbersIn = (text: string): ReadonlyArray<number> => (text.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
const within = (part: number): number => Math.min(1, Math.max(0, part));

/** Of a line `cpu`: what it did, and what of that was nothing. The guests are in the first two already. */
const spentIn = (line: string) => {
  const spent = numbersIn(line).slice(0, 8);
  const [, , , idle = 0, waiting = 0] = spent;
  return { all: spent.reduce((sum, one) => sum + one, 0), idle: idle + waiting };
};

/** The number after a name that begins a line. */
const valueIn = (text: string, name: string): number | undefined => {
  const found = new RegExp(`^${name}\\D*?(\\d+)`, "m").exec(text)?.[1];
  return found === undefined ? undefined : Number(found);
};

const loadOf = ([one, five, fifteen]: ReadonlyArray<number>): Vitals["load"] =>
  one === undefined || five === undefined || fifteen === undefined ? null : { one, five, fifteen };

type Said = Omit<Vitals, "disks">;

function readLinux([stat = "", load = "", memory = "", system = ""]: ReadonlyArray<string>): Said | undefined {
  const [first = "", second = "", ...others] = stat.split("\n");
  const [before, after] = [spentIn(first.replace(/^cpu/, "")), spentIn(second.replace(/^cpu/, ""))];
  const spent = after.all - before.all;
  const [size, available] = [valueIn(memory, "MemTotal:"), valueIn(memory, "MemAvailable:")];
  const started = valueIn(stat, "btime");
  return size === undefined || available === undefined
    ? undefined
    : {
        system: system.trim().replace(/^PRETTY_NAME="?(.*?)"?$/, "$1"),
        startedAt: started === undefined ? null : started * 1000,
        processor: {
          used: spent > 0 ? within(1 - (after.idle - before.idle) / spent) : 0,
          threads: others.filter((line) => /^cpu\d/.test(line)).length,
        },
        load: loadOf(numbersIn(load).slice(0, 3)),
        memory: { used: (size - available) * KB, size: size * KB },
      };
}

/** Its memory in use is what programs have of their own, what cannot be moved, and what is pressed together. */
function readDarwin([activity = "", facts = "", pages = "", system = ""]: ReadonlyArray<string>): Said | undefined {
  const [, , idle, ...load] = numbersIn(activity);
  const [size, page] = [valueIn(facts, "hw.memsize"), valueIn(facts, "hw.pagesize")];
  const count = (name: string) => valueIn(pages, name) ?? 0;
  const used =
    count("Anonymous pages") -
    count("Pages purgeable") +
    count("Pages wired down") +
    count("Pages occupied by compressor");
  const started = valueIn(facts, "kern.boottime");
  return idle === undefined || size === undefined || page === undefined
    ? undefined
    : {
        system: system.trim(),
        startedAt: started === undefined ? null : started * 1000,
        processor: { used: within(1 - idle / 100), threads: valueIn(facts, "hw.logicalcpu") ?? 0 },
        load: loadOf(load),
        memory: { used: used * page, size },
      };
}

/** Each volume once, by the first folder on it. The first of all is the home folder. */
function readDisks(text: string): ReadonlyArray<Disk> {
  const disks = new Map<string, Disk>();
  let folder: string | undefined;
  for (const line of text.split("\n")) {
    const named = /^> (.*)$/.exec(line)?.[1];
    if (named !== undefined) {
      folder = folder === undefined ? "~" : named;
      continue;
    }
    // Names of devices and of folders may have spaces in them.
    const [, size, free, volume] = /\s(\d+)\s+\d+\s+(-?\d+)\s+\d+%\s+(.+)$/.exec(line) ?? [];
    if (folder !== undefined && volume !== undefined && Number(size) > 0 && !disks.has(volume)) {
      disks.set(volume, { folder, free: Math.max(0, Number(free)) * KB, size: Number(size) * KB });
    }
  }
  return [...disks.values()];
}

/** What `measuring` has printed; nothing of a system that it does not know. */
export function readVitals(printed: string): Vitals | undefined {
  const [system, ...parts] = printed.split(/^---\n/m);
  const said = system === "linux\n" ? readLinux(parts) : system === "darwin\n" ? readDarwin(parts) : undefined;
  return said === undefined || said.processor.threads === 0
    ? undefined
    : { ...said, disks: readDisks(parts.at(-1) ?? "") };
}
