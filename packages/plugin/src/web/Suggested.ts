import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import type { ComponentType, ReactNode } from "react";

/** Something that a sign offers. Chosen, it is the mention `loft:<plugin>/<kind>/<id>`. */
export interface Suggested {
  readonly kind: string;
  readonly id: string;
  /** What the message calls it then. */
  readonly label: string;
  /** What tells it from others with the same name. */
  readonly hint?: string;
  readonly isBot?: boolean;
  /** Before it, as large as an icon. */
  readonly Mark: ComponentType<{ readonly className?: string }>;
  /** A word at its end, such as that it is not known yet. */
  readonly tag?: string;
  /** Done as it is chosen. The mention is there at once, and does not wait for it. */
  readonly onChoose?: () => void;
}

export interface SuggestedGroup {
  /** Above its rows. */
  readonly title: string;
  readonly rows: ReadonlyArray<Suggested>;
  /**
   * For what services find among all that they know, which comes after everything else and only once they have answered:
   * how many rows it has at most. Their place is kept from the first, as nothing may move for them.
   */
  readonly rowsLater?: number;
  /** Whether no more of these come: then there is no place for others, and no title over none. */
  readonly isComplete?: boolean;
  /** Those who are still asked for more, or that had nothing to say and why. */
  readonly notes: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    /** None while it is asked. */
    readonly problem?: string;
  }>;
}

export interface SuggestProps {
  /** What is typed behind the sign. */
  readonly query: string;
  /** What stands right before the sign, where `Suggestions` has said that it belongs to it. */
  readonly before?: string | undefined;
  /** Of the project that the message is for: only what this zone may see is offered. */
  readonly zoneId: ZoneId;
  /** The project itself; none before there is one. */
  readonly projectId?: ProjectId | undefined;
  /** The thread that the message goes to; none where it begins one, or is for no thread. */
  readonly threadId?: ThreadId | undefined;
  /** The groups stand beside what Loft offers itself, the one with the best name first, and those with `rowsLater` last. */
  readonly children: (groups: ReadonlyArray<SuggestedGroup>) => ReactNode;
}
