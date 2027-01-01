import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as TestClock from "effect/testing/TestClock";

import { Server } from "../src/address.ts";
import { Apps } from "../src/Apps.ts";
import { WindowEvent } from "../src/electron/ElectronWindow.ts";
import { explainedBy, OTHER_SERVER, RELOAD } from "../src/explanation.ts";
import { LicensesPage } from "../src/LicensesPage.ts";
import { LICENSES_PAGE } from "../src/pages.ts";
import { makeElectron } from "./standIns.ts";

const HOME = Server.make("https://loft.example.com");
const THREAD = `${HOME}/threads/1?at=2`;

type Electron = ReturnType<typeof makeElectron>;
const shownIn = ({ windows }: Electron) => windows.at(-1)?.loaded ?? [];
const last = (electron: Electron) => shownIn(electron).at(-1) ?? "";
const isExplained = (electron: Electron) => explainedBy(last(electron)) !== undefined;

const die = (electron: Electron) =>
  Effect.suspend(() => electron.happen(WindowEvent.Died({ address: last(electron) })));
const dieOften = (electron: Electron, times: number) => Effect.replicateEffect(die(electron), times);
const press = (electron: Electron, address: string) => electron.happen(WindowEvent.HeldBack({ address }));

/** Has the app at a place in a window, without the rest of the shell. */
const inApp = (use: (electron: Electron) => Effect.Effect<void, never, Apps | LicensesPage>) =>
  Effect.gen(function* () {
    const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    const electron = makeElectron({ folder });
    yield* Effect.gen(function* () {
      yield* (yield* Apps).change(HOME, undefined, THREAD.slice(HOME.length));
      yield* use(electron);
    }).pipe(Effect.provide(electron.layer));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

it.effect("loads a page that has died again where it was, in the same window", () =>
  inApp((electron) =>
    Effect.gen(function* () {
      const before = electron.windows.map(({ window }) => window.contents);
      yield* die(electron);
      expect(shownIn(electron)).toEqual([THREAD, THREAD]);
      expect(electron.windows.map(({ window }) => window.contents)).toEqual(before);
    }),
  ),
);

it.effect("says that a page keeps dying, and goes back to it once it is asked to", () =>
  inApp((electron) =>
    Effect.gen(function* () {
      yield* dieOften(electron, 3);
      expect(shownIn(electron)).toEqual([THREAD, THREAD, THREAD, THREAD]);
      yield* die(electron);
      expect(explainedBy(last(electron))).toBe(THREAD);
      expect(electron.noted).not.toContain("up");
      yield* press(electron, RELOAD);
      expect(last(electron)).toBe(THREAD);
      yield* die(electron);
      expect(isExplained(electron)).toBe(true);
    }),
  ),
);

it.effect("leaves the window alone where the explanation dies too, until a while has gone by", () =>
  inApp((electron) =>
    Effect.gen(function* () {
      yield* dieOften(electron, 4);
      const { length } = shownIn(electron);
      yield* die(electron);
      expect(shownIn(electron)).toHaveLength(length);
      yield* TestClock.adjust("1 minute");
      yield* die(electron);
      expect(last(electron)).toBe(THREAD);
    }),
  ),
);

it.effect("counts anew after a page has gone well for a while", () =>
  inApp((electron) =>
    Effect.gen(function* () {
      yield* dieOften(electron, 3);
      yield* TestClock.adjust("1 minute");
      yield* dieOften(electron, 3);
      expect(isExplained(electron)).toBe(false);
      yield* TestClock.adjust("59 seconds");
      yield* die(electron);
      expect(isExplained(electron)).toBe(true);
    }),
  ),
);

it.effect("offers another server in place of the page of one, and not of the shell's own", () =>
  inApp((electron) =>
    Effect.gen(function* () {
      yield* dieOften(electron, 4);
      expect(decodeURIComponent(last(electron))).toContain(OTHER_SERVER);
      yield* press(electron, OTHER_SERVER);
      expect(electron.windows.map(({ loaded }) => loaded.at(-1))).toContain("loft-shell://pages/");

      yield* (yield* LicensesPage).open;
      yield* die(electron);
      expect(shownIn(electron)).toEqual([LICENSES_PAGE, LICENSES_PAGE]);
      yield* dieOften(electron, 3);
      expect(explainedBy(last(electron))).toBe(LICENSES_PAGE);
      expect(decodeURIComponent(last(electron))).not.toContain(OTHER_SERVER);
    }),
  ),
);

it.effect("does nothing for a page that has a link of the explanation in it", () =>
  inApp((electron) =>
    Effect.gen(function* () {
      yield* press(electron, RELOAD);
      yield* press(electron, OTHER_SERVER);
      expect(electron.windows.map(({ loaded }) => loaded)).toEqual([[THREAD]]);
    }),
  ),
);

it.effect("comes back unseen in a window that was put away, and brings it up only to say that it cannot", () =>
  inApp((electron) =>
    Effect.gen(function* () {
      electron.putAway.add(electron.windows[0]?.window.contents ?? 0);
      yield* dieOften(electron, 3);
      expect(electron.noted).not.toContain("up");
      yield* die(electron);
      expect(electron.noted).toContain("up");
    }),
  ),
);
