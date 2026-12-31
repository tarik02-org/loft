import type { ShellNotification } from "@loft/domain/Shell";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import type * as Effect from "effect/Effect";

export type NotificationEvent = Data.TaggedEnum<{
  Pressed: {};
  /** The system did not show it, for what it says. */
  Refused: { readonly why: string };
}>;
export const NotificationEvent = Data.taggedEnum<NotificationEvent>();

export interface NotificationOptions extends Pick<ShellNotification, "tag" | "title" | "body"> {
  readonly isSilent: boolean;
  readonly hear: (event: NotificationEvent) => Effect.Effect<void>;
}

/** Notifications of the system. All go with the scope of the layer. */
export class ElectronNotifications extends Context.Service<
  ElectronNotifications,
  {
    /** In place of the one before with the same tag. */
    readonly show: (options: NotificationOptions) => Effect.Effect<void>;
    readonly close: (tag: string) => Effect.Effect<void>;
  }
>()("@loft/desktop/electron/ElectronNotifications") {}
