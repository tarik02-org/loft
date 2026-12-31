import type { Model } from "@loft/domain/Model";
import type { HandoverItem } from "@loft/domain/Thread";
import type * as Schema from "effect/Schema";
import type { ComponentType } from "react";

/** What a way has said of itself in the server, to be read by the plugin's own schema. */
interface Detailed {
  readonly details: Schema.Json | undefined;
}

/** Where a way is chosen: its options. */
export interface HandoverOptionsProps {
  /** What is set now: an empty object, or what `onChange` was given once. */
  readonly value: Schema.Json;
  readonly onChange: (value: Schema.Json) => void;
  /** Those that threads may use there. */
  readonly models: ReadonlyArray<Model>;
  readonly isDisabled: boolean;
  /** Whether they are for good, in the settings, and not for the next message of a thread. */
  readonly isSetting?: boolean;
}

/** Before the switch, for the way that is taken: in one line, what the engine gets. What it takes is beside it. */
export interface HandoverBeforeProps extends Detailed {
  /** The name of the engine that goes on. */
  readonly engine: string;
}

/** In the thread, while it is at work: in a few words, who does what. From whom to whom it goes, the time and what stops it are beside it. */
export interface HandoverWorkingProps extends Detailed {
  readonly engine: string;
}

/** The note in the thread, in one line. What it cost, and what did not work, is behind it. */
export interface HandoverNoteProps extends Detailed {
  readonly engine: string;
  readonly because: HandoverItem["because"];
}

/** In the inspector: the text that the session was given, and what there is to say of it. */
export interface HandoverPartProps extends Detailed {
  readonly text: string;
}

/**
 * How a way of the plugin's server half looks. Each is for itself: without one, or if it breaks, there is what Loft
 * shows of any way, its name and what it takes.
 */
export interface HandoverLook {
  /** That of the way in the server's half. */
  readonly id: string;
  readonly Options?: ComponentType<HandoverOptionsProps>;
  readonly Before?: ComponentType<HandoverBeforeProps>;
  readonly Working?: ComponentType<HandoverWorkingProps>;
  readonly Note?: ComponentType<HandoverNoteProps>;
  readonly Part?: ComponentType<HandoverPartProps>;
}
