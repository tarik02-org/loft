import type { Mention } from "@loft/domain/Mention";
import type { Known } from "@loft/domain/Who";
import type * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";

import { Opening } from "../Opening.ts";
import type { Caller } from "./Caller.ts";
import type { Whereabouts } from "./Projects.ts";

/**
 * Something that agents are told without asking for it: `docs/plugins/agents.md`. The plugin is trusted, so it may
 * instruct them too. What it passes on from outside goes through `outside`.
 */
interface ContextAbout {
  /** Names it among those of the plugin, and stays the same: by it the agent knows what takes the place of what. */
  readonly id: string;
  /** What it is about, in a few words, for agents and people. */
  readonly title: string;
}

/** One that is the same wherever the agent works. */
interface TimedContext extends ContextAbout {
  /**
   * When it is asked, and where it stands then.
   *
   * - `session`: once, as an agent begins or takes its work up again after a rest. It stands in the instructions, and stays
   *   as it was said then for as long as the agent is at it, whatever is said later: a provider reads all that comes after a
   *   change anew, at the full price. For what is about the project or how to work.
   * - `message`: before each message. It goes with that, and only if it says something else than the agent was told
   *   last. For what changes while the agent works, such as the state of something.
   */
  readonly when: "session" | "message";
  /**
   * Nothing if there is nothing to say now. It may fail. That, or taking longer than three seconds, leaves it out: the
   * agent goes on without it, and the details of the thread show it. Ask `Equipment` which accounts it may read
   * with. More than 20,000 characters are cut.
   */
  readonly text: Effect.Effect<string | null, Error, Caller>;
}

/** Where the agent is as it is told something. */
export interface At {
  readonly where: Whereabouts;
  /**
   * Whether a program outside has a hand in this turn, which could have the agent pass on what it is told. What is said
   * then is for this turn alone.
   */
  readonly isForOutside: boolean;
}

export interface PlacedText {
  readonly text: string;
  /** The places that it says something of, as `place` of `Projects` names them. */
  readonly about: ReadonlyArray<string>;
  /** Those of them of which it says something that the agent does not know from its own work; all of them without it. */
  readonly news?: ReadonlyArray<string>;
}

/** What is known of the places that an agent works at, such as notes about a repository. */
interface PlacedContext extends ContextAbout {
  /**
   * It stands in the instructions, and stays as it was said for as long as the conversation goes on, also after a rest.
   * What is said later counts once the agent leaves a place that the text is about, comes to one that has news, shows
   * another branch, or was quiet for an hour. So answer with what is known now, and leave to Loft whether that is told.
   */
  readonly when: "place";
  /** The rest is as with `text` of the others. */
  readonly tellAt: (at: At) => Effect.Effect<PlacedText | null, Error, Caller>;
}

/** What a message brings with it: who wrote it, and what it speaks of. */
export interface Spoken {
  /** Who wrote it in a service outside. Several come together where one message waited for another. */
  readonly writers: ReadonlyArray<Known>;
  /** What the person or an agent speaks of in it. What somebody outside links to is not here: it is their word alone. */
  readonly mentions: ReadonlyArray<Mention>;
}

/** Something about one thing that a message brings, such as a person. */
export interface SpokenPart {
  /** Of the thing, so that what is said of it later takes the place of what was said before. */
  readonly id: string;
  readonly title: string;
  readonly text: string;
}

/** What there is to know of whom or what a message brings. */
interface SpokenContext extends ContextAbout {
  /**
   * With each message that brings something. What was told of a thing is not told again until it is another text, and
   * stays when later messages do not speak of it any more.
   */
  readonly when: "spoken";
  /** The rest is as with `text` of the others. */
  readonly tellOf: (spoken: Spoken) => Effect.Effect<ReadonlyArray<SpokenPart>, Error, Caller>;
}

export interface ToldLast {
  /** The `known` that went with what the agent was told last; nothing if it was not told yet. */
  readonly known: Schema.Json | undefined;
  /**
   * When an agent of the thread last said or did something, in milliseconds since the epoch; nothing if none has yet. It is
   * looked up as you ask for it.
   */
  readonly lastSaid: Effect.Effect<number | undefined>;
  /** What it was told was summed up since, so it may have lost it. */
  readonly isForgotten: boolean;
  /** As in `At`: what is left out for that turn stays in `known` as it was, and so is told with a later one. */
  readonly isForOutside: boolean;
}

export interface Changed {
  /** Only what is new, and empty if nothing is. */
  readonly text: string;
  /** What the agent knows with that, for the next time. It is kept with the session. */
  readonly known: Schema.Json;
}

/** What has changed of something since the agent was told last. */
interface ChangesContext extends ContextAbout {
  /**
   * With each message, beside what was told before, and not in its place. It wakes nobody. For what an agent has to know
   * once, such as what the person did meanwhile, where `message` would say all of it again.
   */
  readonly when: "changes";
  /** The rest is as with `text` of the others. */
  readonly tellSince: (last: ToldLast) => Effect.Effect<Changed | null, Error, Caller>;
}

export type PluginContext = TimedContext | PlacedContext | SpokenContext | ChangesContext;

/** Tells agents something in their instructions, or with a message when it changes. */
export class Told extends Opening<Told, PluginContext>()("@loft/plugin/server/Told") {}
