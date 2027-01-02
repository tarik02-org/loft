import pads from "./made/pads.html" with { type: "text" };

/** What the agent does next, once it was asked or has the results of its calls. */
export interface Step {
  readonly says?: string;
  readonly calls?: ReadonlyArray<{ readonly name: string; readonly input: Readonly<Record<string, unknown>> }>;
  /** So long it takes for it. */
  readonly seconds: number;
}

export interface ToldThread {
  readonly title: string;
  readonly asked: string;
  readonly steps: ReadonlyArray<Step>;
  /** When it was asked, before the pictures were taken, in minutes. */
  readonly ago: number;
  readonly level: "ask" | "work" | "full";
  readonly model: string;
  /** Whether nobody has looked at what it came to. */
  readonly isUnread?: true;
  /** What the person may want to say next. */
  readonly next?: string;
  /** Whether the first thing that it asks for is allowed at once. */
  readonly isAllowedFirst?: true;
  /** What it is at when the pictures are taken; without it, it rests. */
  readonly ends?: "asking" | "working";
}

export interface ToldProject {
  readonly name: string;
  readonly folder?: string;
  readonly threads: ReadonlyArray<ToldThread>;
}

const bash = (command: string, description: string) => ({
  name: "bash",
  input: { at: "hub", command, description },
});
const read = (path: string) => ({ name: "read", input: { at: "hub", path } });
const edit = (path: string, ...edits: ReadonlyArray<readonly [string, string]>) => ({
  name: "edit",
  input: { at: "hub", path, edits: edits.map(([oldText, newText]) => ({ oldText, newText })) },
});
const write = (path: string, content: string) => ({ name: "write", input: { at: "hub", path, content } });

/** All of them made up. */
export const MODELS = [
  { id: "pilot-3", name: "Pilot 3", window: 1_000_000, efforts: ["low", "medium", "high"], price: [4, 20] },
  { id: "loadmaster", name: "Loadmaster", window: 200_000, efforts: ["low", "medium"], price: [0.4, 2] },
  { id: "lookout-mini", name: "Lookout Mini", window: 128_000, efforts: ["low"], price: [0.1, 0.4] },
] as const;

/** The files there are before anybody asks for anything, by folder. */
export const FOLDERS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "launch-windows": {
    "README.md": "# Launch windows\n\nWhen ships can start from each pad of the spaceport, a page for each day.\n",
    "package.json": `{
  "name": "launch-windows",
  "private": true,
  "type": "module",
  "scripts": { "test": "sh scripts/test.sh" }
}
`,
    "scripts/test.sh": `echo "✓ windows are six hours apart"
echo "✓ a day in June has four windows"
grep -q "clocks go back" test/launches.test.ts && echo "✓ the night on which the clocks go back"
echo
echo "$(grep -c '^test(' test/launches.test.ts) passed"
`,
    "src/time.ts": `const HOUR = 3_600_000;

export const addHours = (at: Date, hours: number) => new Date(at.getTime() + hours * HOUR);

/** Midnight at the spaceport, whatever the clocks do. */
export function startOfDay(day: LocalDay): Date {
  return new Date(\`\${day}T00:00:00\${offsetAt(day)}\`);
}
`,
    "src/launches.ts": `import { nextPass, PASSES_EVERY } from "./orbit.ts";
import type { Pad } from "./pads.ts";
import { addHours, startOfDay } from "./time.ts";

export interface LaunchWindow {
  readonly opens: Date;
  readonly closes: Date;
}

/** A ship can only start while the station passes over its pad. */
export function windowsOf(day: LocalDay, pad: Pad): LaunchWindow[] {
  const from = startOfDay(day);
  const until = addHours(from, 24);

  const windows: LaunchWindow[] = [];
  for (let opens = nextPass(from, pad); opens < until; opens = addHours(opens, PASSES_EVERY)) {
    windows.push({ opens, closes: addHours(opens, 0.2) });
  }
  return windows;
}
`,
    "src/orbit.ts": `import type { Pad } from "./pads.ts";

/** In hours: so long the station takes from one pass over a pad to the next. */
export const PASSES_EVERY = 6;

/** The first pass over a pad from then on. */
export function nextPass(from: Date, pad: Pad): Date {
  const every = PASSES_EVERY * 3_600_000;
  const passes = Math.ceil((from.getTime() - pad.passedAt.getTime()) / every);
  return new Date(pad.passedAt.getTime() + passes * every);
}
`,
    "src/pads.ts": `export interface Pad {
  readonly name: string;
  /** One time at which the station passed over it. */
  readonly passedAt: Date;
}
`,
    "test/launches.test.ts": `import { expect, test } from "./harness.ts";
import { windowsOf } from "../src/launches.ts";
import { NORTH_PAD, timeOf } from "./pads.ts";

test("windows are six hours apart", () => {
  const times = windowsOf("2050-06-01", NORTH_PAD).map(({ opens }) => timeOf(opens));
  expect(times).toEqual(["00:24", "06:24", "12:24", "18:24"]);
});

test("a day in June has four windows", () => {
  expect(windowsOf("2050-06-02", NORTH_PAD).length).toBe(4);
});
`,
  },
  "runway-lights": {
    "README.md": "# Runway lights\n\nWhen each light of the spaceport is on, and who is told when one is not.\n",
    "lights.yaml": `north-runway:
  color: green
  every: 4s
south-runway:
  color: red
  every: 4s
beacon:
  color: white
  every: 15s
`,
    "src/schedule.ts": "export const isDark = (sun: Sun, now: Date) => now < sun.rises || now > sun.sets;\n",
    "src/watch.ts": "export const LATE = 3;\n",
    "scripts/status": `printf 'LIGHT          COLOR   EVERY   SEEN\\n'
printf 'north-runway   green   4s      2s ago\\n'
printf 'south-runway   red     4s      1s ago\\n'
printf 'beacon         white   15s     9s ago\\n'
`,
  },
  pads: {
    "README.md": "# Landing pads\n\nWho stands where, and until when.\n",
    "pads.csv": `pad,width,ship,from,to
2,110,Heron,Wed 08:00,Fri 16:00
4,120,Marigold,Thu 06:00,Thu 20:00
4,120,Marigold,Sat 09:00,Sun 08:00
5,80,Tern,Thu 18:00,Sat 12:00
7,95,Juniper,Wed 10:00,Thu 09:00
`,
  },
  "shuttle-timetable": {
    "README.md":
      "# Shuttle timetable\n\nWhen the shuttles between the spaceport and the city leave, and how full they are.\n",
    "scripts/count": "echo 'september.csv: 450 shuttles, 68 400 people'\n",
  },
  "fuel-plan": {
    "README.md": "# Fuel plan\n\nWhich truck fuels which ship.\n",
    "plan.csv": "truck,ship,from,to\n1,Tern,08:00,11:30\n2,Heron,09:00,12:00\n2,Juniper,12:30,16:00\n",
    "scripts/check": "echo 'plan.csv: 3 ships, 2 trucks, nothing overlaps'\n",
    "scripts/deploy": "echo 'The plan is on the boards of pad 2'\n",
  },
};

const day = 24 * 60;

export const PROJECTS: ReadonlyArray<ToldProject> = [
  {
    name: "Launch windows",
    folder: "launch-windows",
    threads: [
      {
        title: "A launch window is missing in October",
        next: "Commit it, and look at March too",
        asked:
          "On 30 October 2050 the table of the north pad has only four launch windows, but there should be five. Can you find out why, and mend it?",
        ago: 14,
        level: "work",
        model: "pilot-3",
        steps: [
          {
            says: "I'll look at how a day is cut, as that is the night on which the clocks go back.",
            calls: [
              bash("grep -rn 'addHours\\|startOfDay' src", "Find where a day begins and ends"),
              read("src/launches.ts"),
              read("src/time.ts"),
            ],
            seconds: 9,
          },
          {
            says: "A day is taken for 24 hours here, and that one has 25. What comes in the last hour is lost.",
            calls: [
              edit(
                "src/launches.ts",
                [
                  'import { addHours, startOfDay } from "./time.ts";',
                  'import { addHours, dayAfter, startOfDay } from "./time.ts";',
                ],
                [
                  "  const until = addHours(from, 24);",
                  "  // Not 24 hours: twice a year a day is shorter or longer.\n  const until = startOfDay(dayAfter(day));",
                ],
              ),
              edit("src/time.ts", [
                "/** Midnight at the spaceport",
                "export const dayAfter = (day: LocalDay): LocalDay => toLocalDay(addHours(noonOf(day), 24));\n\n/** Midnight at the spaceport",
              ]),
              edit("test/launches.test.ts", [
                "NORTH_PAD).length).toBe(4);\n});\n",
                'NORTH_PAD).length).toBe(4);\n});\n\ntest("the night on which the clocks go back", () => {\n  const times = windowsOf("2050-10-30", NORTH_PAD).map(({ opens }) => timeOf(opens));\n  expect(times).toEqual(["00:24", "05:24", "11:24", "17:24", "23:24"]);\n});\n',
              ]),
            ],
            seconds: 34,
          },
          { calls: [bash("sh scripts/test.sh", "Run the tests")], seconds: 6 },
          {
            says: `The missing window opens at **23:24**, in the hour that 30 October has more than other days.

- \`windowsOf\` took a day for 24 hours. It now ends where the next one begins.
- A test has that night, and all three pass.

The day in March on which the clocks go forward was wrong too: it showed the first window of the next day.`,
            seconds: 11,
          },
        ],
      },
    ],
  },
  {
    name: "Runway lights",
    folder: "runway-lights",
    threads: [
      {
        title: "Tell the crew when a light is late",
        next: "Try it with the south runway",
        asked: "Have the crew told when a light was not seen for three of its turns.",
        ago: 52,
        level: "work",
        model: "pilot-3",
        steps: [
          {
            says: "Each light has its own time between two flashes, so three turns are 12 seconds at the runways and 45 at the beacon.",
            calls: [read("lights.yaml"), read("src/watch.ts")],
            seconds: 7,
          },
          {
            calls: [
              write(
                "src/watch.ts",
                `/** So many turns a light may miss. */
export const LATE = 3;

export function isLate(light: Light, now: Date): boolean {
  return now.getTime() - light.seenAt.getTime() > LATE * light.every;
}
`,
              ),
              bash("sh scripts/status", "Look at the lights"),
            ],
            seconds: 18,
          },
          {
            says: `The crew is told once a light has missed three turns, and again when it is back.

- At the runways that is after **12 seconds**.
- At the beacon it is after **45 seconds**.`,
            seconds: 9,
          },
        ],
      },
    ],
  },
  {
    name: "Fuel plan",
    folder: "fuel-plan",
    threads: [
      {
        title: "Friday's plan",
        asked: "Check the plan for Friday, and put it on the boards of pad 2 if nothing overlaps.",
        ago: 4,
        level: "ask",
        model: "pilot-3",
        isAllowedFirst: true,
        ends: "asking",
        steps: [
          {
            calls: [{ name: "read", input: { at: "hub", path: "plan.csv" } }],
            seconds: 8,
          },
          {
            says: "The plan has three ships for two trucks, and nothing overlaps.",
            calls: [bash("sh scripts/deploy pad-2", "Put the plan on the boards of pad 2")],
            seconds: 5,
          },
        ],
      },
    ],
  },
  {
    name: "Landing pads",
    folder: "pads",
    threads: [
      {
        title: "Free pads on Friday",
        next: "Yes, keep pad 7 for the Juniper",
        asked: "Which pads are free on Friday for a ship of 90 meters? Show me on a map.",
        ago: 27,
        level: "work",
        model: "pilot-3",
        isUnread: true,
        steps: [
          { calls: [read("pads.csv")], seconds: 6 },
          { calls: [write("pads.html", pads)], seconds: 41 },
          {
            calls: [{ name: "crafts__show", input: { at: "hub", path: "pads.html", title: "Landing pads" } }],
            seconds: 4,
          },
          {
            says: `Two are wide enough and free all day: **pad 4** with 120 m, and **pad 7** with 95 m. Pad 2 is free from 16:00.

Pad 7 is nearer to the fuel tanks. Shall I keep it for the *Juniper*?`,
            seconds: 9,
          },
        ],
      },
    ],
  },
  {
    name: "Shuttle timetable",
    folder: "shuttle-timetable",
    threads: [
      {
        title: "Which shuttles are full?",
        next: "Add a second shuttle at 8 and at 17",
        asked: "Which shuttles were too full in September? Draw it for me.",
        ago: 75,
        level: "work",
        model: "pilot-3",
        steps: [
          { calls: [bash("sh scripts/count september", "Count the people of September")], seconds: 8 },
          {
            says: `\`\`\`mermaid
---
config:
  xyChart:
    width: 700
    height: 250
---
xychart-beta
  title "People on each shuttle, and its 200 seats"
  x-axis [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]
  y-axis 0 --> 250
  bar [92, 188, 231, 164, 118, 96, 131, 142, 127, 149, 206, 238, 193, 121, 84]
  line [200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 200]
\`\`\`

Those at **8:00**, **16:00** and **17:00** had more people than seats on most days. The one at 11:00 was half empty.`,
            seconds: 33,
          },
        ],
      },
    ],
  },
  {
    name: "Launch evenings",
    threads: [
      {
        title: "A timetable for both evenings",
        asked: "Make a timetable for the two evenings on which people come to watch a launch.",
        ago: 2,
        level: "work",
        model: "pilot-3",
        ends: "working",
        steps: [{ seconds: 5 }],
      },
      {
        title: "The last shuttle is too early",
        asked: "People miss the last shuttle after a launch. What could we do?",
        ago: 5 * day,
        level: "work",
        model: "pilot-3",
        steps: [
          {
            says: "On evenings with a launch another could leave at 21:30, which takes one crew an hour and a half more.",
            seconds: 17,
          },
        ],
      },
    ],
  },
  {
    name: "Mission control",
    threads: [
      {
        title: "Prices for the winter",
        asked: "Write down what a pad costs from November on.",
        ago: 1 * day + 200,
        level: "work",
        model: "loadmaster",
        steps: [{ says: "From November on a pad costs a third less, but for the two at the fuel tanks.", seconds: 12 }],
      },
      {
        title: "Print a table for each pad",
        asked: "Can we print one page for each pad, with the month on it?",
        ago: 3 * day + 95,
        level: "work",
        model: "loadmaster",
        steps: [{ says: "Yes: one page for each pad and month, in the size that the boards take.", seconds: 21 }],
      },
    ],
  },
];
