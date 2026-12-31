import { expect, it } from "vite-plus/test";

import { readVitals } from "./readVitals.ts";

const KB = 1024;
const LINUX = `linux
---
cpu  1000 0 500 8000 500 0 0 0 0 0
cpu  1060 0 520 8300 520 0 0 0 0 0
cpu0 530 0 260 4150 260 0 0 0 0 0
cpu1 530 0 260 4150 260 0 0 0 0 0
btime 1797700490
---
0.52 0.61 1.50 2/1234 56789
---
MemTotal:       32000000 kB
MemFree:         1000000 kB
MemAvailable:   20000000 kB
Buffers:          500000 kB
Cached:         18000000 kB
---
PRETTY_NAME="Ubuntu 26.04 LTS"
---
> /home/kim
/dev/nvme0n1p2 480000000 120000000 336000000      27% /
> /srv/work
/dev/mapper/big disk 960000000 950000000 9600000      99% /srv/big disk
> /srv/gone
> /home/kim/site
/dev/nvme0n1p2 480000000 120000000 336000000      27% /
`;

it("reads what Linux says, with each volume once, by the first folder that is on it", () => {
  expect(readVitals(LINUX)).toEqual({
    system: "Ubuntu 26.04 LTS",
    startedAt: 1_797_700_490_000,
    // Of 400 that passed, 320 were idle or waited for a disk.
    processor: { used: expect.closeTo(0.2, 10), threads: 2 },
    load: { one: 0.52, five: 0.61, fifteen: 1.5 },
    memory: { used: 12_000_000 * KB, size: 32_000_000 * KB },
    disks: [
      { folder: "~", free: 336_000_000 * KB, size: 480_000_000 * KB },
      { folder: "/srv/work", free: 9_600_000 * KB, size: 960_000_000 * KB },
    ],
  });
});

const MACOS = `darwin
---
 10 15 75  1.20 2.89 3.22
---
hw.logicalcpu: 12
hw.memsize: 34359738368
hw.pagesize: 16384
kern.boottime: { sec = 1797700490, usec = 49589 } Sat Dec 19 19:14:50 2026
---
Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                   496274.
Pages wired down:                               1000.
Pages purgeable:                                 200.
Anonymous pages:                                3000.
Pages stored in compressor:                   439453.
Pages occupied by compressor:                    400.
---
macOS 27.2.1
---
> /Users/kim
/dev/disk3s5   482746452 433664228  49082224      90% /System/Volumes/Data
`;

it("reads what macOS says", () => {
  expect(readVitals(MACOS)).toEqual({
    system: "macOS 27.2.1",
    startedAt: 1_797_700_490_000,
    processor: { used: 0.25, threads: 12 },
    load: { one: 1.2, five: 2.89, fifteen: 3.22 },
    memory: { used: 4200 * 16_384, size: 34_359_738_368 },
    disks: [{ folder: "~", free: 49_082_224 * KB, size: 482_746_452 * KB }],
  });
});

it("knows nothing of another system, or of words that are cut off", () => {
  expect(readVitals("other\n")).toBeUndefined();
  expect(readVitals("")).toBeUndefined();
  expect(readVitals(LINUX.slice(0, 60))).toBeUndefined();
});
