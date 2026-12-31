import type { ThreadId } from "@loft/domain/Thread";
import type { HotkeyChord } from "@tanstack/react-hotkeys";
import { useContext, useEffect, useLayoutEffect, useRef } from "react";

import { CommandsContext } from "../host/clientContexts.ts";

/** How a command is called at the beginning of a message, behind `/`, where skills are called too. */
export interface Slash {
  /** Letters, digits and hyphens. */
  readonly word: string;
  /** Another word that finds it too, and calls it. */
  readonly also?: string;
  /** What may stand behind it, for the field to ask for, such as `what to keep`. Without it, nothing may. */
  readonly takes?: string;
  /** Whether it opens a choice where nothing stands behind it: then it is done as soon as it is picked from the list. */
  readonly isChoice?: true;
}

/** Something a person does with a key, or from the list of commands. What it does is said where it can be done. */
export interface Command {
  /** What the keys that a person gives it are kept by. */
  readonly id: string;
  readonly title: string;
  /** The heading it is listed under. */
  readonly group: string;
  /** Until a person changes them. `Mod` is ⌘ on a Mac, and Ctrl elsewhere. */
  readonly keys: ReadonlyArray<HotkeyChord>;
  /** What else the list of commands finds it by. */
  readonly words?: string;
  /** Where its keys count: only in a terminal, everywhere else, only over the settings, or only in a file. Without it, everywhere. */
  readonly where?: "terminal" | "elsewhere" | "settings" | "file";
  /**
   * For what a browser does with its own window, before any page hears of the key: it counts also in what needs all keys
   * itself, such as a browser in a tab.
   */
  readonly isOfWindow?: true;
  /** Whether it goes on while its key is held. */
  readonly repeats?: boolean;
  /** For one that is of use only as a key, and would be noise in the list of commands. */
  readonly isListed?: false;
  /** For one that is about the conversation, and is called in its message field too. */
  readonly slash?: Slash;
}

export interface CommandOptions extends Omit<Command, "id"> {
  readonly plugin: string;
  /** One in the plugin. */
  readonly name: string;
}

/** A command of a plugin. The app's own have no slash in their IDs. */
export const makeCommand = ({ plugin, name, ...command }: CommandOptions): Command => ({
  ...command,
  id: `${plugin}/${name}`,
});

/** What a command is told that was called in a message. */
export interface Called {
  /** As it was written behind the word, in Markdown. */
  readonly text: string;
  /** The thread whose message it was; none before there is one. */
  readonly threadId: ThreadId | undefined;
  /** Puts it back into the message field, for one that could not be done. */
  readonly giveBack: () => void;
  /** Sends the agent a message in its place, with the files and all else that the field has. */
  readonly send: (text: string) => void;
}
/** Without anything where a key was pressed, or it was chosen from a list. */
export type RunCommand = (called?: Called) => void;

/** What a command does, by a component that can do it now. */
export interface Offer {
  readonly run: RunCommand;
  /** Asked when the key is pressed. */
  readonly when: () => boolean;
  /** Whether it is of an open dialog. Under one, no other is run. */
  readonly isInDialog: boolean;
}

export interface CommandOffers {
  /** Until what it answers is called. Of several that can, the last one counts. */
  readonly offer: (id: string, offer: () => Offer | undefined) => () => void;
}

export interface OfferOptions {
  readonly when?: () => boolean;
  readonly isInDialog?: boolean;
}

const always = () => true;

/** Says what commands do, by their IDs, for as long as the component is there. One that is `undefined` cannot be done now. */
export function useOffers(
  runs: Readonly<Record<string, RunCommand | undefined>>,
  { when = always, isInDialog = false }: OfferOptions = {},
): void {
  const commands = useContext(CommandsContext);
  if (commands === undefined) {
    throw new Error("Commands are run only in the app");
  }
  const latest = useRef({ runs, when, isInDialog });
  useLayoutEffect(() => {
    latest.current = { runs, when, isInDialog };
  });
  // One value for the effect to go by. No ID has a line break.
  const ids = Object.keys(runs).join("\n");
  useEffect(() => {
    const ends = (ids === "" ? [] : ids.split("\n")).map((id) =>
      commands.offer(id, () => {
        const { runs: current, ...options } = latest.current;
        const run = current[id];
        return run === undefined ? undefined : { run, ...options };
      }),
    );
    return () => {
      for (const end of ends) {
        end();
      }
    };
  }, [commands, ids]);
}

export const useCommand = (command: Command, run: RunCommand | undefined, options?: OfferOptions): void => {
  useOffers({ [command.id]: run }, options);
};
