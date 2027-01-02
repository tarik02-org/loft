import type { AppMenu, AppMenuEntry, ShellServer } from "@loft/domain/Shell";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

/** What the person has chosen that Electron does not do by itself. */
export type MenuChosen = Data.TaggedEnum<{
  /** For the page that the menu is of. */
  Command: { readonly id: string };
  Server: { readonly origin: string };
  OtherServer: {};
  NewWindow: {};
  Licenses: {};
}>;
export const MenuChosen = Data.taggedEnum<MenuChosen>();

export interface SystemMenus {
  readonly menus: ReadonlyArray<AppMenu>;
  readonly servers: ReadonlyArray<ShellServer>;
  /** Of the sign in the Dock, which only a Mac has. */
  readonly dock: ReadonlyArray<AppMenuEntry>;
}

/** The menu of the program. Those of a window's texts come with `ElectronWindow`. */
export class ElectronMenu extends Context.Service<
  ElectronMenu,
  {
    /** Hears what is chosen, until the scope closes. */
    readonly hear: (handle: (chosen: MenuChosen) => Effect.Effect<void>) => Effect.Effect<void, never, Scope.Scope>;
    /** Shows these, in the place of those before. */
    readonly show: (menus: SystemMenus) => Effect.Effect<void>;
  }
>()("@loft/desktop/electron/ElectronMenu") {}
