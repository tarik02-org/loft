import type { ProjectId } from "@loft/domain/Project";
import type * as Effect from "effect/Effect";
import type { ComponentType, ReactNode } from "react";

import { Opening } from "../Opening.ts";
import type { TabAddress } from "../client/Tab.ts";
import type { TabLabel } from "./Tab.tsx";

/** What a page on the web is of. */
export interface FoundPage {
  /** The ID of the thing, as mentions have it. */
  readonly id: string;
  /** A short one that stays, for an address that stands in a text by itself: `app#12`. */
  readonly name: string;
  /** Whether that is an ID, such as a commit's, which is written as code. */
  readonly isId?: boolean;
  /** What is known of it besides its label, on hover. */
  readonly about?: string | undefined;
  /** Before its tab is opened: where the address leads to within it. */
  readonly onOpen?: () => void;
}

/** Things that messages speak of. The server's half reads them to agents. */
export interface MentionLook {
  readonly kind: string;
  /** Draws `children` with how it looks now. `written` is what the message calls it. */
  readonly Label: ComponentType<{
    readonly id: string;
    readonly written: string;
    readonly children: (label: TabLabel) => ReactNode;
  }>;
  /** The tab that shows it, among those of a project if there is one; nothing for an ID that is none. */
  readonly tab: (id: string, projectId: ProjectId | undefined) => TabAddress | undefined;
  /** A button on the row of a tool that links to this mention. */
  readonly CallAction?: ComponentType<{ readonly id: string; readonly open: () => void }>;
  /** Shown while the pointer rests anywhere on the line of the call. */
  readonly CallPreview?: ComponentType<{ readonly id: string }>;
  /**
   * For what has no tab: its ID is the key of its row on the plugin's page of the app, which shows it. `calledOf` says what
   * a message calls one whose address is pasted there; nothing for one that is gone.
   */
  readonly row?: { readonly calledOf: (id: string) => Effect.Effect<string | undefined> };
  /** For what has no tab: its page on the web, where the browser opens it. */
  readonly addressOf?: (id: string) => string | undefined;
  /**
   * Knows such things by the addresses of their pages, so that links to them open here. It answers at once with what
   * it has, and asks nobody elsewhere: a text may have hundreds of links. Nothing for a page of anything else.
   */
  readonly Page?: ComponentType<{
    readonly address: string;
    readonly children: (page: FoundPage | undefined) => ReactNode;
  }>;
}

export class Mentions extends Opening<Mentions, MentionLook>()("@loft/plugin/web/Mentions") {}
