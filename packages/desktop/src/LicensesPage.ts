import type { Noted } from "@loft/domain/Licenses";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";

/** The window with the terms of what others made that is in the shell. There is one at most. */
export class LicensesPage extends Context.Service<
  LicensesPage,
  {
    /** One that is there comes to the front. */
    readonly open: Effect.Effect<void>;
    /** What the window with these contents is to show; nothing if it is another one. */
    readonly shownTo: (contents: number) => Effect.Effect<Option.Option<ReadonlyArray<Noted>>>;
    /** Opens the file of Chromium for it, in what the system has for that. */
    readonly openChromium: (contents: number) => Effect.Effect<Option.Option<null>>;
  }
>()("@loft/desktop/LicensesPage") {}
