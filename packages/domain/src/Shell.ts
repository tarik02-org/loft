import * as Schema from "effect/Schema";

import { Chosen } from "./Theme.ts";

/** A notification that the shell is to show. */
export const ShellNotification = Schema.Struct({
  /** Another one each time that there is something new. */
  id: Schema.String,
  /** One with the same tag takes the place of the one before. */
  tag: Schema.String,
  title: Schema.String,
  body: Schema.String,
  /** Where in the app it leads. */
  path: Schema.String,
});
export type ShellNotification = typeof ShellNotification.Type;

/** What can be done to a text by the menu of a field. */
export const EDITS = ["cut", "copy", "paste", "pastePlain", "selectAll"] as const;
const Edit = Schema.Literals(EDITS);
export type ShellEdit = typeof Edit.Type;

/** A menu that the person asked for on a text, where the page has none of its own. It is at the pointer. */
export const ShellMenu = Schema.Struct({
  /** Whether it is a field, and not only something that is selected. */
  isField: Schema.Boolean,
  /** What can be done there now. */
  can: Schema.Array(Edit),
  /** One that the dictionary does not know, under the pointer; else it is empty. */
  misspelled: Schema.String,
  /** What it may be instead, the best one first. */
  suggestions: Schema.Array(Schema.String),
});
export type ShellMenu = typeof ShellMenu.Type;

/** What the person has chosen in the menu that the shell asked for last. */
export const ShellChosen = Schema.Union([
  Schema.TaggedStruct("Edit", { edit: Edit }),
  /** Puts this in the place of the misspelled word. */
  Schema.TaggedStruct("Respell", { word: Schema.String }),
  /** Has the dictionary know that word from now on. */
  Schema.TaggedStruct("Learn", {}),
  /** They want the menu of the system. */
  Schema.TaggedStruct("System", {}),
]);
export type ShellChosen = typeof ShellChosen.Type;

/** What the app asks the shell to do with the Loft server on this computer. */
export const ShellLocalAction = Schema.Literals(["open", "start", "stop", "restart", "remove", "log"]);
export type ShellLocalAction = typeof ShellLocalAction.Type;

/** A server that the desktop shell remembers, in the order it shows them. */
export const ShellServer = Schema.Struct({
  origin: Schema.String,
  name: Schema.String,
  isLocal: Schema.Boolean,
  isCurrent: Schema.Boolean,
  isPinned: Schema.Boolean,
});
export type ShellServer = typeof ShellServer.Type;

/** What the desktop shell knows about the Loft server on this computer. */
export const ShellLocalServer = Schema.Struct({
  /** Whether this build of the desktop app brings a local server along. */
  isAvailable: Schema.Boolean,
  state: Schema.Literals(["none", "stopped", "starting", "running", "failing"]),
  version: Schema.NullOr(Schema.String),
  address: Schema.NullOr(Schema.String),
  data: Schema.NullOr(Schema.String),
  problem: Schema.NullOr(Schema.String),
});
export type ShellLocalServer = typeof ShellLocalServer.Type;

/** What the desktop shell shares with an open Loft page: saved servers and the local server on this computer. */
export const ShellDesktop = Schema.Struct({
  servers: Schema.Array(ShellServer),
  local: ShellLocalServer,
  askOnLaunch: Schema.Boolean,
});
export type ShellDesktop = typeof ShellDesktop.Type;

/**
 * What the app tells the desktop shell that it runs in. The app comes from the server and may be newer than the shell,
 * which passes over what it does not know.
 */
export const ShellMessage = Schema.Union([
  /** How many things wait for the person. */
  Schema.TaggedStruct("Unread", { count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) }),
  /** What the frame of the window goes by. */
  Schema.TaggedStruct("Mode", { mode: Chosen.fields.mode }),
  /** Asks the person for another server. */
  Schema.TaggedStruct("OtherServer", {}),
  /** Switches this window to one of the saved servers. */
  Schema.TaggedStruct("SwitchServer", { server: Schema.String }),
  /** Starts, stops, restarts, opens, views logs for, or removes the server on this computer. */
  Schema.TaggedStruct("LocalAction", { action: ShellLocalAction }),
  /** Sets whether the desktop app asks which server to open when several are saved. */
  Schema.TaggedStruct("SetAskOnLaunch", { ask: Schema.Boolean }),
  /** Opens the page of a service to sign in on, which leads back into the app. */
  Schema.TaggedStruct("SignInAt", {
    address: Schema.String,
    /** Whether the page goes on by itself with the way back, as with other links. Otherwise it is loaded with that. */
    goesOn: Schema.optionalKey(Schema.Boolean),
  }),
  /** All that the person was told and has not looked at; nothing where they want no notifications in this app. */
  Schema.TaggedStruct("Told", { all: Schema.NullOr(Schema.Array(ShellNotification)) }),
  /**
   * Asks for the window of the shell in which the person chooses what agents get of this computer. The page has no say in
   * that. `word` is of `computers.invite`, for one that belongs to no Loft yet.
   */
  Schema.TaggedStruct("ThisComputer", { word: Schema.NullOr(Schema.String) }),
  /** Asks for the window with the terms of what the shell is made of. */
  Schema.TaggedStruct("Licenses", {}),
  /** Shows this one now, as a person wants to see whether it works. */
  Schema.TaggedStruct("Notify", { one: ShellNotification }),
  /** Answers a menu that the shell has asked for, once each: a page has no say in the clipboard by itself. */
  Schema.TaggedStruct("Chosen", { chosen: ShellChosen }),
  /** Signs the person in again, on a Loft that the shell has on this computer. */
  Schema.TaggedStruct("SignInHere", {}),
]);
export type ShellMessage = typeof ShellMessage.Type;

/** What the shell tells a page of the computer that both are on. */
export const ShellComputer = Schema.Struct({
  /** That of the Loft Link that the shell brings, or that is there already. */
  protocol: Schema.Int,
  /** Whether it is one of this Loft, of another one, or of none. */
  belongs: Schema.Literals(["here", "elsewhere", "nowhere"]),
  /** By which this Loft knows it, if it is one of its own. */
  key: Schema.NullOr(Schema.String),
});
export type ShellComputer = typeof ShellComputer.Type;

/** What has come of a file that the person gave to the page, and that agents are to read where it is. */
export const ShellGiven = Schema.Union([
  /** They may. This is where it really is. */
  Schema.TaggedStruct("Given", { path: Schema.String }),
  /** Why not, in words for the person. */
  Schema.TaggedStruct("NotGiven", { why: Schema.String }),
]);
export type ShellGiven = typeof ShellGiven.Type;
export const ShellTaken = Schema.Union([
  Schema.TaggedStruct("Taken", {}),
  /** Nothing was done, as it would end so many commands. */
  Schema.TaggedStruct("WouldEnd", { commands: Schema.Int }),
  Schema.TaggedStruct("NotTaken", { why: Schema.String }),
]);
export type ShellTaken = typeof ShellTaken.Type;

export interface ShellBridge {
  /** Where people open this server, where the page has another address: `homeAddress` of `@loft/ui`. */
  readonly address?: string;
  readonly tell: (message: ShellMessage) => void;
  /** Has links that were opened elsewhere go to a path of the app, until what it answers is called. */
  readonly follow?: (go: (path: string) => void) => () => void;
  /** It asks the person where a page is not ready to go. An older one would only not close, and say nothing. */
  readonly asksBeforeLeaving?: true;
  /** This Loft is on the same computer, and the shell signs the person in there without a password. */
  readonly signsInHere?: true;
  /** It has a window with the terms of what it is made of. */
  readonly hasLicenses?: true;
  /** Hears of this computer, now and as that changes; nothing where agents cannot work on it. */
  readonly heedComputer?: (heed: (now: ShellComputer | null) => void) => () => void;
  /** Where a file is that the person gave to the page, by dropping it or choosing it; nothing for one that is nowhere. */
  readonly pathOf?: (file: File) => string;
  /**
   * Has agents of this Loft read a file or a folder that the person gave to the page, and nothing else of the computer. The
   * shell finds out by itself where that is: a page cannot name a path.
   */
  readonly give?: (file: File) => Promise<ShellGiven>;
  /** Takes back what is at a path, whichever page gave it. */
  readonly takeBack?: (path: string, mayEnd: boolean) => Promise<ShellTaken>;
  /** Hears why the system shows no notification, until what it answers is called. An older one shows none at all. */
  readonly heedRefusals?: (heed: (why: string) => void) => () => void;
  /** Draws the menus of fields itself, until what it answers is called. An older one has only the system's. */
  readonly heedMenus?: (heed: (menu: ShellMenu) => void) => () => void;
  /** Hears of the desktop shell's saved servers and local server status, until what it answers is called. */
  readonly heedDesktop?: (heed: (now: ShellDesktop) => void) => () => void;
  /** Whether the page should turn two-finger trackpad swipes into history steps; `false` only when macOS turns it off. */
  readonly swipesHistory?: boolean;
}
/** The window of a page that runs in the shell has it before the page begins. */
export interface ShellWindow {
  readonly loftShell?: ShellBridge;
}
