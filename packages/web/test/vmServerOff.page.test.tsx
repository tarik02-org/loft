import { draw, typeInto } from "./draw.ts";

import type { ShownProvider } from "@loft/domain/Machine";
import { USUAL_ROOM } from "@loft/domain/Room";
import type { SaidRoom } from "@loft/domain/Room";
import { ProviderId } from "@loft/domain/Template";
import type { SeenVitals } from "@loft/domain/Vitals";
import { waitUntil } from "@loft/domain/testing/waiting";
import type { TurnedOff } from "@loft/domain/TurnedOff";
import { TurnedOffContext } from "@loft/plugin/host/clientContexts";
import { VitalsContext } from "@loft/plugin/kit/Vitals";
import { ServerRow } from "@loft/plugin-microsandbox/web/Servers";
import { Tips } from "@loft/ui/Tip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import { useState } from "react";
import { flushSync } from "react-dom";
import type { ComponentProps } from "react";
import { expect, it } from "vite-plus/test";

const ATTIC: ShownProvider = {
  id: ProviderId.make("microsandbox:1"),
  name: "microsandbox on attic",
  can: { suspend: true, keepsDisk: true },
  gives: [],
  copies: "always",
  made: 2,
  problem: null,
  since: null,
};
const limits: Array<unknown> = [];
/** One that nobody works at has no limits for all together. */
let [system, together]: [string, unknown] = ["linux", null];
let room: SaidRoom = USUAL_ROOM;
// SAFETY: the row asks these only.
const client = {
  servers: () =>
    Effect.succeed([
      {
        providerId: ATTIC.id,
        name: "attic",
        state: "Here",
        problem: null,
        comes: null,
        most: { cpus: 4 },
        system,
        together,
        room,
      },
    ]),
  limit: (limit: unknown) => Effect.sync(() => void limits.push(limit)),
  statuses: () => Effect.succeed([{ key: ATTIC.id, status: { state: { _tag: "Well" }, facts: [] } }]),
} as unknown as ComponentProps<typeof ServerRow>["client"];

function Page() {
  const [list, setList] = useState<ReadonlyArray<TurnedOff>>([]);
  return (
    <TurnedOffContext
      value={{
        list,
        set: (row, isOff) => {
          setList(isOff ? [row] : []);
        },
      }}
    >
      <p>{JSON.stringify(list)}</p>
      <ServerRow client={client} provider={ATTIC} />
    </TurnedOffContext>
  );
}

const field = (name: string) => document.querySelector<HTMLInputElement>(`[role=dialog] input[name=${name}]`);
const press = async (selector: string, text = "") => {
  const button = await Effect.runPromise(
    Effect.sync(() =>
      [...document.querySelectorAll<HTMLElement>(selector)].find(({ textContent }) => textContent.includes(text)),
    ).pipe(waitUntil(`${selector} ${text}`, (found) => found !== undefined)),
  );
  button.click();
};

it("turns a server for VMs off and on in the menu of its row", async () => {
  const { place } = draw(
    <QueryClientProvider client={new QueryClient()}>
      <Tips>
        <Page />
      </Tips>
    </QueryClientProvider>,
  );
  const says = (text: string) =>
    Effect.runPromise(
      Effect.sync(() => place.textContent).pipe(waitUntil(`“${text}” on the page`, (all) => all.includes(text))),
    );
  const [more, entry] = [`[aria-label="More for ${ATTIC.name}"]`, "[role=menuitem]"];
  await press(more);
  await press(entry, "Turn off");
  await says("Turned off");
  expect(place.textContent).toContain(JSON.stringify([{ page: "microsandbox", row: ATTIC.id }]));
  await press(more);
  await press(entry, "Turn on");
  await says("[]");
  expect(place.textContent).not.toContain("Turned off");
});

it("sets the most that a sandbox there may have, where an empty field is all", async () => {
  draw(
    <QueryClientProvider client={new QueryClient()}>
      <Tips>
        <Page />
      </Tips>
    </QueryClientProvider>,
  );
  await press(`[aria-label="More for ${ATTIC.name}"]`);
  await press("[role=menuitem]", "Limits…");
  await Effect.runPromise(
    Effect.sync(() => field("cpus")?.value).pipe(waitUntil("the limits of now", (value) => value === "4")),
  );
  expect([field("memory")?.value, field("disk")?.value]).toEqual(["", ""]);
  flushSync(() => {
    for (const [name, value] of [
      ["cpus", ""],
      ["memory", "2.5"],
    ] as const) {
      const input = field(name);
      if (input !== null) {
        typeInto(input, value);
      }
    }
  });
  await press("[role=dialog] button", "Save");
  await Effect.runPromise(Effect.sync(() => limits.length).pipe(waitUntil("the limits", (count) => count > 0)));
  expect(limits).toEqual([{ providerId: ATTIC.id, most: { memoryMb: 2560 }, together: null, room: USUAL_ROOM }]);
});

it("sets what all of them may have together where somebody works at the computer", async () => {
  limits.length = 0;
  system = "windows";
  together = {
    said: { awake: 6, cpus: null, memoryMb: 24 * 1024, diskGb: null },
    usual: { cpus: 8, memoryMb: 47 * 1024, diskGb: null },
    isComputer: true,
  };
  draw(
    <QueryClientProvider client={new QueryClient()}>
      <Tips>
        <Page />
      </Tips>
    </QueryClientProvider>,
  );
  await press(`[aria-label="More for ${ATTIC.name}"]`);
  await press("[role=menuitem]", "Limits…");
  await Effect.runPromise(
    Effect.sync(() => field("together-memory")?.value).pipe(waitUntil("the limits of now", (value) => value === "24")),
  );
  // What it goes by without a word of the person.
  expect([field("together-cpus")?.placeholder, field("together-disk")?.placeholder]).toEqual(["8", "Any"]);
  flushSync(() => {
    const input = field("together-disk");
    if (input !== null) {
      typeInto(input, "100");
    }
  });
  await press("[role=dialog] button", "Save");
  await Effect.runPromise(Effect.sync(() => limits.length).pipe(waitUntil("the limits", (count) => count > 0)));
  expect(limits).toEqual([
    {
      providerId: ATTIC.id,
      most: { cpus: 4 },
      together: { awake: 6, cpus: null, memoryMb: 24 * 1024, diskGb: 100 },
      room: USUAL_ROOM,
    },
  ]);
});

const GB = 1024 ** 3;
const VITALS: SeenVitals = {
  of: ATTIC.id,
  at: 0,
  hour: [],
  vitals: {
    system: "Debian 14",
    startedAt: null,
    processor: { used: 0, threads: 8 },
    load: null,
    memory: { used: 0, size: GB },
    disks: [
      { folder: "~", free: GB, size: 100 * GB },
      { folder: "/srv", free: GB, size: 1300 * GB },
    ],
  },
};

it("sets how much of the disk stays free, which goes by its size without a word of the person, or turns that off", async () => {
  limits.length = 0;
  [system, together, room] = ["linux", null, { ...USUAL_ROOM, untilGb: 90 }];
  draw(
    <QueryClientProvider client={new QueryClient()}>
      <Tips>
        <VitalsContext value={new Map([[ATTIC.id, VITALS]])}>
          <Page />
        </VitalsContext>
      </Tips>
    </QueryClientProvider>,
  );
  const saves = async (count: number) => {
    await press("[role=dialog] button", "Save");
    await Effect.runPromise(Effect.sync(() => limits.length).pipe(waitUntil("the limits", (saved) => saved === count)));
    const dialog = Effect.sync(() => document.querySelector("[role=dialog]"));
    await Effect.runPromise(dialog.pipe(waitUntil("the dialog to close", (found) => found === null)));
    return limits.at(-1);
  };
  const open = async () => {
    await press(`[aria-label="More for ${ATTIC.name}"]`);
    await press("[role=menuitem]", "Limits…");
    await Effect.runPromise(
      Effect.sync(() => field("room-until")?.value).pipe(waitUntil("the marks of now", (value) => value === "90")),
    );
  };
  await open();
  expect([field("room-below")?.placeholder, field("room-until")?.placeholder]).toEqual(["50", "75"]);
  expect(field("room-until")?.min).toBe("51");
  flushSync(() => {
    const input = field("room-below");
    if (input !== null) {
      typeInto(input, "60");
    }
  });
  expect(field("room-until")?.placeholder).toBe("90");
  expect(await saves(1)).toMatchObject({ room: { isKept: true, belowGb: 60, untilGb: 90 } });
  await open();
  await press("[role=dialog] label", "before the disk is full");
  await Effect.runPromise(
    Effect.sync(() => field("room-until")).pipe(waitUntil("the marks to go", (input) => input === null)),
  );
  // They are what they were once it is on again.
  expect(await saves(2)).toMatchObject({ room: { isKept: false, belowGb: null, untilGb: 90 } });
});
