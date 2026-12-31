import { Notices, NOTICES_FILE } from "@loft/domain/Licenses";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

import { ElectronApp } from "./electron/ElectronApp.ts";
import { ElectronShell } from "./electron/ElectronShell.ts";
import { ElectronWindow } from "./electron/ElectronWindow.ts";
import type { OpenWindow } from "./electron/ElectronWindow.ts";
import { LicensesPage } from "./LicensesPage.ts";
import { LICENSES_PAGE, OWN } from "./pages.ts";

const decodeNotices = Schema.decodeEffect(Notices);

export const makeLicensesPage = Effect.fn("makeLicensesPage")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const app = yield* ElectronApp;
  const system = yield* ElectronShell;
  const windows = yield* ElectronWindow;
  const shown = yield* Ref.make(Option.none<OpenWindow>());
  /** As `build/notices.ts` has left it. */
  const file = path.join(import.meta.dirname, "..", NOTICES_FILE);
  const windowAt = (contents: number) =>
    Effect.map(
      Ref.get(shown),
      Option.filter((window) => window.contents === contents),
    );

  return LicensesPage.of({
    open: Effect.gen(function* () {
      const before = yield* Ref.get(shown);
      if (Option.isSome(before)) {
        yield* before.value.bringUp;
        return;
      }
      const window = yield* windows.open({
        partition: OWN,
        // Any narrower than 768, and what is in it looks as on a phone.
        width: 820,
        height: 720,
        minWidth: 480,
        minHeight: 400,
        isFrameless: true,
        preload: "pagePreload",
        mayGo: () => false,
        hear: (event) =>
          event._tag === "Closed"
            ? Ref.set(shown, Option.none())
            : event._tag === "Asked"
              ? system.openOutside(event.address)
              : Effect.void,
      });
      yield* Ref.set(shown, Option.some(window));
      yield* window.load(LICENSES_PAGE);
    }),
    shownTo: Effect.fn("LicensesPage.shownTo")(function* (contents) {
      return Option.isNone(yield* windowAt(contents))
        ? Option.none()
        : Option.some(yield* Effect.orDie(Effect.flatMap(fs.readFileString(file), decodeNotices)));
    }),
    openChromium: Effect.fn("LicensesPage.openChromium")(function* (contents) {
      if (Option.isNone(yield* windowAt(contents))) {
        return Option.none();
      }
      yield* system.openFile(yield* app.chromiumLicenses);
      return Option.some(null);
    }),
  });
});

export const LicensesPageLive = Layer.effect(LicensesPage, makeLicensesPage());
