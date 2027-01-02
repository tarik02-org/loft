// The names alone, for preloads: they run in the sandbox and stay small. `contract.ts` says what goes over each.

/** What the app tells the shell. */
export const TELL = "loft/tell";

/** Where in the app a link leads that was opened elsewhere. */
export const GO = "loft/go";
/** Whether the app goes there by itself. */
export const FOLLOWS = "loft/follows";

/** Why the system shows no notification. */
export const REFUSED = "loft/refused";

/** Whether an app wants to hear of this computer, and what there is to say. */
export const HEEDS_COMPUTER = "loft/heeds-computer";
export const COMPUTER = "loft/computer";

/** Whether an app draws the menus of its fields, and one that it is to draw. */
export const HEEDS_MENUS = "loft/heeds-menus";
export const MENU = "loft/menu";

/** Whether an app opens a menu of its own by Alt, and what has become of that. */
export const HEEDS_APP_MENU = "loft/heeds-app-menu";
export const APP_MENU = "loft/app-menu";

/** Whether an app wants to hear of the desktop shell's saved servers and local server status. */
export const HEEDS_DESKTOP = "loft/heeds-desktop";
export const DESKTOP = "loft/desktop";

/** What the shell is at as it installs Loft on this computer. */
export const LOCAL_STEP = "loft/local-step";

/** Something that the shell's own pages show is another one now. */
export const SHOWN_CHANGED = "loft/shown-changed";

/** What the shell's own pages ask. */
export const asks = (name: string): string => `loft/pages/${name}`;

/** What an app asks of this computer. Its own preload finds the path of what is to be given. */
export const GIVE = "app/give";
export const TAKE_BACK = "app/take-back";

/** The argument that tells a preload the origin of the pages it is for. */
export const SERVER_ARGUMENT = "--loft-server=";
/** And the one with the address by which people know that server. */
export const ADDRESS_ARGUMENT = "--loft-address=";
/** Says that this server is on this computer, where the shell signs its person in. */
export const LOCAL_ARGUMENT = "--loft-local";
/** Says that the system has turned off two-finger swipe navigation between pages (macOS). */
export const NO_SWIPE_ARGUMENT = "--loft-no-swipe";
