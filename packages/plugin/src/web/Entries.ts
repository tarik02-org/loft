import type { Environment } from "@loft/domain/Environment";
import type { FileAddress } from "@loft/domain/FilePlace";
import type { Project } from "@loft/domain/Project";
import type { Provider } from "@loft/domain/Provider";
import type { Reference } from "@loft/domain/Reference";
import type { Thread } from "@loft/domain/Thread";
import type { MenuAction } from "@loft/ui/ContextMenu";
import type * as Effect from "effect/Effect";
import { useContext } from "react";
import type { ComponentType } from "react";

import type { Command } from "../client/Command.ts";
import type { Anywhere, InProject } from "../client/services.ts";
import { PlaceEntriesContext } from "../host/contexts.ts";
import { missing } from "../host/missing.ts";
import { Opening } from "../Opening.ts";
import type { Icon } from "./Tab.tsx";

/** What a press leads to: something at once, or a dialog that asks for more. */
export type Pressed<Name extends string, About, Needs> =
  | { readonly run: (about: About) => Effect.Effect<unknown, never, Needs>; readonly Dialog?: undefined }
  | {
      readonly Dialog: ComponentType<Readonly<Record<Name, About>> & { readonly onClose: () => void }>;
      readonly run?: undefined;
    };

interface Said {
  /** With three dots if it asks for more: `Remind…`. */
  readonly label: string;
  readonly icon: Icon;
}

type EntryAt<Name extends string, About, Needs> = Said &
  Pressed<Name, About, Needs> & {
    readonly at: Name;
    /** Without it, for all of them. */
    readonly isFor?: (about: About) => boolean;
  };

/** Something to do, in the menu that `at` says. `run`, `Dialog` and `isFor` get what the menu is of. */
export type Entry =
  /** In the menu of a project. */
  | EntryAt<"project", Project, Anywhere>
  /** In the menu of a thread. Its rows show that `run` goes on until that is over. */
  | (EntryAt<"thread", Thread, Anywhere> & {
      /** By which it is among the commands too, for the thread that is open. It is added to `Commands` as well. */
      readonly command?: Command;
    })
  /** In the menu of a message, of a call, and of words that are selected in one: for what keeps it or goes on with it. */
  | EntryAt<"passage", Passage, InProject>
  /** In the menu of a provider that is a service with an address, in the settings. */
  | EntryAt<"provider", Provider, Anywhere>
  /** In the menu of a file, in the tab Files and at its own tab. */
  | EntryAt<"file", FileAddress, InProject>
  /** In the menus of folders and files of an environment, of changes, and of the environment itself. */
  | {
      readonly at: "place";
      readonly entriesOf: (place: EnvironmentPlace) => ReadonlyArray<PlaceEntry>;
      /** Calls when `entriesOf` says something else than before, until what it gives back is called. */
      readonly onChange?: (changed: () => void) => () => void;
    };
export type PlaceEntry = Said & Pressed<"place", EnvironmentPlace, Anywhere>;

/** Words of a thread. */
export interface Passage {
  /** The words, whose they are, and where they stand, also once they are not shown any more. */
  readonly reference: Reference;
  readonly thread: Thread;
  readonly project: Project;
}

/** A folder or a file in an environment, or the environment itself. */
export interface EnvironmentPlace {
  readonly environment: Environment;
  /** The full path. Of the environment itself it is the folder to begin in, and there is none if nobody knows it now. */
  readonly path?: string | undefined;
  /** Of a file, the line that the person is at, or the first. */
  readonly line?: number;
}

export class Entries extends Opening<Entries, Entry>()("@loft/plugin/web/Entries") {}

export type PlaceEntries = (place: EnvironmentPlace) => ReadonlyArray<MenuAction>;
/** What all plugins do with a place in an environment, for a menu of it. */
export const usePlaceEntries = (): PlaceEntries => useContext(PlaceEntriesContext) ?? missing();
