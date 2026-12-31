import type { NotificationKind } from "@loft/domain/NotificationChoice";
import type { PluginId } from "@loft/domain/Plugin";
import type { ThreadId } from "@loft/domain/Thread";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Opening } from "../Opening.ts";
import type { Self } from "../Self.ts";

/** What a person is told. It has the title of the thread and what is wanted there, and nothing of what was said in it. */
export interface ToNotify {
  /** Nothing where it is of many together, or only to see that it works. */
  readonly threadId: ThreadId | undefined;
  /** The same. */
  readonly kind: NotificationKind | undefined;
  readonly title: string;
  readonly body: string;
  /** Leads to it in Loft. */
  readonly url: string;
  /** Whether it comes without a sound. */
  readonly isQuiet: boolean;
  /** What `tell` answered for the one that this takes the place of, if that was not taken back. */
  readonly before: string | undefined;
}

/** Why somebody was not told, or it was not taken back, in words for the person. */
export class NotTold extends Schema.TaggedError<NotTold>()("NotTold", {
  detail: Schema.String,
  /** It would fail again, however often it is tried. */
  isFinal: Schema.Boolean,
}) {
  override get message(): string {
    return this.detail;
  }
}

/**
 * One more way to a person while they are not in the app, beside browsers. Loft decides what is told, when, and when it
 * is over: `docs/internals/services.md`. What fails is tried again, later and later.
 */
export interface NotificationChannel {
  /** Among those of the plugin, where it has several: the same for good, as what a person has chosen goes by it. */
  readonly name?: string;
  readonly title: string;
  /** The plugin that people know it by, if that is another one: its sign, and the page where it is set up. */
  readonly of?: PluginId;
  /** Whether it can tell anybody. Until then the settings lead to the page of the plugin. */
  readonly isReady: Effect.Effect<boolean>;
  /**
   * Answers with what `takeBack` and the next one of the same thread need to find it. Nothing if the person has it there
   * already in another way.
   */
  readonly tell: (one: ToNotify) => Effect.Effect<string | undefined, NotTold>;
  /** The person has seen it, or it does not hold any more. */
  readonly takeBack: (told: string) => Effect.Effect<void, NotTold>;
}

/** They are off until a person turns them on, or sets one up that is for nothing else. */
export class NotificationChannels extends Opening<
  NotificationChannels,
  NotificationChannel,
  {
    /**
     * For one that is for nothing but this, as a person has just set it up: it is told all that browsers are. What they
     * have chosen before stays.
     */
    readonly turnOn: (by: Self["Service"], name?: string) => Effect.Effect<void>;
  }
>()("@loft/plugin/server/NotificationChannels") {}
