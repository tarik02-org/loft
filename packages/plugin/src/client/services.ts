import type { Teller } from "../host/Teller.ts";
import type { GoTo } from "./GoTo.ts";
import type { Message } from "./Message.ts";
import type { Tabs } from "./Tabs.ts";

/** What an effect may ask the app for wherever a person starts it: `yield* GoTo`. `Teller` is for `tell` and `orTell`. */
export type Anywhere = GoTo | Message | Teller;
/** The same where the person is in a project, whose tabs these are. */
export type InProject = Anywhere | Tabs;
