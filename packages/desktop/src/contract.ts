import { ComputerRules } from "@loft/domain/Computer";
import { Noted } from "@loft/domain/Licenses";
import { LocalServerState } from "@loft/domain/LocalServer";
import {
  ShellComputer,
  ShellDesktop,
  ShellGiven,
  ShellMenu,
  ShellMenuNews,
  ShellMessage,
  ShellTaken,
} from "@loft/domain/Shell";
import * as Schema from "effect/Schema";

import { Server } from "./address.ts";
import {
  APP_MENU,
  COMPUTER,
  DESKTOP,
  FOLLOWS,
  GIVE,
  GO,
  HEEDS_APP_MENU,
  HEEDS_COMPUTER,
  HEEDS_DESKTOP,
  HEEDS_MENUS,
  LOCAL_STEP,
  MENU,
  REFUSED,
  SHOWN_CHANGED,
  TAKE_BACK,
  TELL,
} from "./channels.ts";
import { LinkState } from "./linkAnswers.ts";
import { Problem } from "./ServerProblem.ts";

// All that passes between the shell and its windows. Both sides take the types from here, and read with these schemas
// what comes from the other.

/** Something that is told, without an answer. */
const makeNews = <Message, Encoded extends Schema.Json>(name: string, message: Schema.Codec<Message, Encoded>) => ({
  name,
  decode: Schema.decodeUnknownOption(message),
  encode: Schema.encodeSync(message),
});
export type News<Message> = ReturnType<typeof makeNews<Message, Schema.Json>>;

/** Told by the pages of a server, which may be newer than the shell: it passes over what it does not know. */
export const Tell = makeNews(TELL, ShellMessage);
export const Follows = makeNews(FOLLOWS, Schema.Boolean);
/** Told by the shell: the path of a place in the app. */
export const Go = makeNews(GO, Schema.String);
export const HeedsComputer = makeNews(HEEDS_COMPUTER, Schema.Boolean);
/** Told by the shell: what a page may know of the computer; nothing if agents cannot work on it. */
export const ComputerNews = makeNews(COMPUTER, Schema.NullOr(ShellComputer));
/** Told by the shell: what the system said as it did not show a notification. */
export const Refused = makeNews(REFUSED, Schema.String);

export const HeedsMenus = makeNews(HEEDS_MENUS, Schema.Boolean);
/** Told by the shell: a menu that the page is to draw. */
export const MenuNews = makeNews(MENU, ShellMenu);

export const HeedsAppMenu = makeNews(HEEDS_APP_MENU, Schema.Boolean);
/** Told by the shell: what the person did with the menu of the app. */
export const AppMenuNews = makeNews(APP_MENU, ShellMenuNews);

export const HeedsDesktop = makeNews(HEEDS_DESKTOP, Schema.Boolean);
/** Told by the shell: the saved servers and local server status. */
export const DesktopNews = makeNews(DESKTOP, ShellDesktop);

/** Progress phases shown while bringing up Loft on this computer. */
export const LocalProgressStep = Schema.Literals(["copying", "starting", "updating", "signingIn", "ready"]);
export type LocalProgressStep = typeof LocalProgressStep.Type;

/** A question of a page. */
const makeAsk = <Input, InputEncoded extends Schema.Json, Answer, AnswerEncoded extends Schema.Json>(
  name: string,
  input: Schema.Codec<Input, InputEncoded>,
  answer: Schema.Codec<Answer, AnswerEncoded>,
) => ({
  name,
  encodeInput: Schema.encodeSync(input),
  decodeInput: Schema.decodeUnknownEffect(input),
  encodeAnswer: Schema.encodeEffect(answer),
  decodeAnswer: Schema.decodeUnknownEffect(answer),
});
export type Ask<Input, Answer> = ReturnType<typeof makeAsk<Input, Schema.Json, Answer, Schema.Json>>;

/** Asked by the page of a server, whose preload says where that is which the person gave to it; nowhere if it is empty. */
export const Give = makeAsk(GIVE, Schema.String, ShellGiven);
export const TakeBack = makeAsk(TAKE_BACK, Schema.Struct({ path: Schema.String, mayEnd: Schema.Boolean }), ShellTaken);

export const LocalState = Schema.Union([
  LocalServerState.fields.state,
  Schema.Literals(["stopping", "restarting", "deleting"]),
]);
export type LocalState = typeof LocalState.Type;

export const Shown = Schema.Struct({
  /** Their origins, the last one first. */
  servers: Schema.Array(Server),
  /** Servers pinned to the top of the picker, in their dragged order. */
  pinnedServers: Schema.Array(Server),
  /** Last-opened timestamps (epoch ms) for sorting unpinned servers. */
  lastUsed: Schema.Array(Schema.Struct({ server: Server, at: Schema.Finite })),
  /** Whether to show the picker on launch when several servers are saved. */
  askOnLaunch: Schema.Boolean,
  /** The one that could not be opened. */
  failed: Schema.NullOr(
    Schema.Struct({ server: Server, problem: Problem, isRemoval: Schema.optionalKey(Schema.Boolean) }),
  ),
  /** The host of a server that a link leads to, and that the person has not connected to. */
  offered: Schema.NullOr(Schema.String),
  /** The one of the servers that is on this computer, and has no name that says so. */
  local: Schema.NullOr(Server),
  /** Whether this desktop app brings a local server along. */
  hasLocal: Schema.Boolean,
  /** Current state of the local server service, or what the person has it do. */
  localState: LocalState,
  /** Why it needs attention; nothing if it does not. */
  localProblem: Schema.NullOr(Schema.String),
  /** Whether that one is wanted, and has to be started first. */
  isBringing: Schema.Boolean,
  /** What the person is at who starts the app for the first time; nothing for others. */
  onboarding: Schema.NullOr(
    Schema.Struct({
      step: Schema.Literal("where"),
      /** What was chosen in it already. */
      chosen: Schema.NullOr(Schema.Literals(["here", "there"])),
      /** Which one it is, and of how many. */
      nth: Schema.Int,
      of: Schema.Int,
    }),
  ),
});
export type Shown = typeof Shown.Type;

export const Look = makeAsk("look", Schema.Null, Shown);
/** Opens a server, after which the page is gone; or answers why not. */
/** `isOpenWell`: the person was told that nothing encrypts the way. */
export const Connect = makeAsk(
  "connect",
  Schema.Struct({ server: Server, isOpenWell: Schema.Boolean }),
  Schema.NullOr(Problem),
);
export const Forget = makeAsk("forget", Server, Schema.Null);
/** Persists the pinned servers in their dragged order. */
export const PinServers = makeAsk("pin-servers", Schema.Array(Server), Schema.Null);
/** Persists whether to show the server picker on launch when several servers exist. */
export const SetAskOnLaunch = makeAsk("ask-on-launch", Schema.Boolean, Schema.Null);

/** What the person has chosen in the step on where Loft runs. Nothing is for going back to the question. */
export const ChooseWhere = makeAsk("onboarding/where", Schema.NullOr(Schema.Literals(["here", "there"])), Schema.Null);
/** Has Loft run on this computer, and opens it, after which the page is gone; or answers why not. */
export const OpenLocal = makeAsk("local/open", Schema.Null, Schema.NullOr(Problem));
/** Marks the active local setup page as left so an in-flight install does not hijack navigation. */
export const CancelLocal = makeAsk("local/cancel", Schema.Null, Schema.Null);
/** Told by the shell meanwhile. */
export const LocalStep = makeNews(LOCAL_STEP, LocalProgressStep);
/** What to know before the one on this computer is stopped, or its data deleted. */
export const LookAtLocal = makeAsk(
  "local/look",
  Schema.Null,
  Schema.Struct({
    /** The folder with all that it keeps; nothing if that can't be said. */
    data: Schema.NullOr(Schema.String),
    /** How many agents are at work there. */
    agents: Schema.Int,
  }),
);
/** Answers once it is done. How it goes, and why it failed, is in what the page shows. */
export const RunLocal = makeAsk("local/run", Schema.Literals(["start", "stop", "restart"]), Schema.Null);
/** Deletes it with all that it keeps; or answers why not. */
export const DeleteLocal = makeAsk("local/delete", Schema.Null, Schema.NullOr(Schema.String));
/** Told by the shell: what the page shows is to be asked for again. */
export const ShownChanged = makeNews(SHOWN_CHANGED, Schema.Null);
/** Opens the file with what the one on this computer says. */
export const ShowLocalLog = makeAsk("local/log", Schema.Null, Schema.Null);

/** What the window for this computer begins with. */
export const ComputerShown = Schema.Struct({
  /** The Loft that it is for, as the shell knows it. */
  server: Server,
  /** What the computer gives now, and to which Loft; nothing if it belongs to none. */
  now: Schema.NullOr(
    Schema.Struct({
      server: LinkState.fields.server,
      rules: LinkState.fields.rules,
      tickets: LinkState.fields.tickets,
      running: LinkState.fields.running,
    }),
  ),
  problem: Schema.NullOr(Schema.String),
  /** Whether something can be closed there within a folder that agents read. */
  closes: Schema.Boolean,
  /** The home folder of the person. */
  home: Schema.String,
  /** What to know before it is connected, if others could be on the way to that Loft. */
  openWay: Schema.NullOr(Schema.String),
});
export type ComputerShown = typeof ComputerShown.Type;
export const ChosenRules = Schema.Struct({
  rules: ComputerRules,
  /** The paths of what was dropped into conversations, and is to be read there no more. */
  taken: Schema.Array(Schema.String),
  mayEnd: Schema.Boolean,
  /** The person has read what `openWay` says. */
  anyway: Schema.Boolean,
});
export type ChosenRules = typeof ChosenRules.Type;
export const ComputerSaved = Schema.Union([
  /** The window is gone by then. */
  Schema.TaggedStruct("Done", {}),
  /** Nothing was changed, as it would end so many commands. */
  Schema.TaggedStruct("WouldEnd", { commands: Schema.Int }),
  /** Loft has to be told by a person that it is this one. */
  Schema.TaggedStruct("Code", { code: Schema.String }),
  Schema.TaggedStruct("Problem", { words: Schema.String }),
]);
export type ComputerSaved = typeof ComputerSaved.Type;

export const LookAtComputer = makeAsk("computer/look", Schema.Null, ComputerShown);
export const ChosenFolder = Schema.Union([
  /** With what is closed in it at first, as in a home folder. */
  Schema.TaggedStruct("Chosen", { folders: ComputerRules.fields.folders }),
  /** The person closed the dialog. */
  Schema.TaggedStruct("None", {}),
  Schema.TaggedStruct("Problem", { words: Schema.String }),
]);
export type ChosenFolder = typeof ChosenFolder.Type;
/** By a dialog of the system. */
export const ChooseFolder = makeAsk("computer/folder", Schema.Null, ChosenFolder);
export const SaveComputer = makeAsk("computer/save", ChosenRules, ComputerSaved);
export const RemoveComputer = makeAsk("computer/remove", Schema.Null, ComputerSaved);

/** What the shell is made of, with its terms. */
export const LookAtLicenses = makeAsk("licenses/look", Schema.Null, Schema.Array(Noted));
/** Opens those of all that is in Chromium, which are too many for a page of the shell. */
export const OpenChromium = makeAsk("licenses/chromium", Schema.Null, Schema.Null);
