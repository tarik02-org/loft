import { isFolderPath } from "@loft/domain/FilePlace";
import { isAttached, renderMention } from "@loft/domain/Mention";
import type { Mention, MentionKind, MentionTarget, PluginTarget } from "@loft/domain/Mention";
import {
  BookOpenTextIcon,
  CircleAlertIcon,
  FileIcon,
  FolderIcon,
  FolderKanbanIcon,
  MessageSquareIcon,
  PlugIcon,
  PuzzleIcon,
  QuoteIcon,
  ScanTextIcon,
  ServerIcon,
  Settings2Icon,
  SquareTerminalIcon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { createContext, useContext } from "react";
import type { ComponentProps, ReactNode } from "react";

import { carded } from "#/base/carded.ts";
import { Spinner } from "#/base/spinner.tsx";
import { cn } from "#/base/utils.ts";
import { Tip } from "#/base/Tip.tsx";

export const MENTION_ICONS: Readonly<Record<MentionKind, LucideIcon>> = {
  thread: MessageSquareIcon,
  environment: ServerIcon,
  project: FolderKanbanIcon,
  terminal: SquareTerminalIcon,
  skill: BookOpenTextIcon,
  files: FolderIcon,
  file: FileIcon,
  equipment: PlugIcon,
  message: QuoteIcon,
  attachment: FileIcon,
  capture: ScanTextIcon,
  settings: Settings2Icon,
};

/** Shows what a text speaks of. There is none where there are no tabs. */
export const OpenMentionContext = createContext<((mention: MentionTarget) => void) | undefined>(undefined);

export interface MentionLook {
  readonly title: string;
  readonly icon: ReactNode;
  /** Why it is only a text now. */
  readonly problem?: string;
}
type MentionOfPlugin = PluginTarget & Pick<Mention, "label">;

/** Draws something with how a thing of a plugin looks. The app has the plugins, and gives this. */
export type RenderPluginMention = (mention: MentionOfPlugin, draw: (look: MentionLook) => ReactNode) => ReactNode;
export const PluginMentionContext = createContext<RenderPluginMention>((mention, draw) =>
  draw({ title: mention.label, icon: <PuzzleIcon />, problem: `From the plugin ${mention.plugin}` }),
);

/** Why something of Loft that a text speaks of is only a text now. The app knows, and says it. */
export const MentionProblemContext = createContext<(mention: Mention) => string | undefined>(() => undefined);

/** Whether a mention is all that its paragraph has, so that there is room for more than its name. */
export const AloneContext = createContext(false);

/** Draws words from a thread that a text cites. The app knows threads, and gives this. */
export const CitationContext = createContext<(mention: Mention) => ReactNode>(({ label }) => `“${label}”`);

/** Draws whom an agent calls in a chat, by the ID that they have there. The app knows of chats, and gives this. */
export const CalledContext = createContext<(id: string) => ReactNode>((id) => id);

/** A file or a capture that is with a message, where the text of that speaks of it. */
export interface AttachedLook {
  readonly name: string;
  /** The address of a picture. */
  readonly preview?: string | undefined;
  readonly isComing?: boolean;
  /** Why it is not there. */
  readonly problem?: string | undefined;
}
/** Those of the message that is written there, by what its text calls them. */
export const AttachedLooksContext = createContext<ReadonlyMap<string, AttachedLook> | undefined>(undefined);
/** Draws one in a text that was sent, which opens it. The app has the message, and gives this. */
export const AttachedContext = createContext<(mention: Mention) => ReactNode>((mention) => (
  <span className={mentionChip()}>
    <MentionLabel mention={mention} />
  </span>
));

export const mentionChip = (className?: string) =>
  cn(
    "inline-flex max-w-64 items-center gap-1 rounded-md bg-foreground/[0.08] px-1.5 align-baseline text-[0.93em] font-medium text-foreground no-underline",
    className,
  );

const Label = ({ title, icon, problem }: MentionLook) => (
  <Tip says={problem}>
    <span className={cn("inline-flex min-w-0 items-center gap-1", problem !== undefined && "text-muted-foreground")}>
      <span aria-hidden className="contents [&_svg]:size-3 [&_svg]:shrink-0">
        {icon}
      </span>
      <span className="truncate">{title}</span>
      {problem !== undefined && <span className="sr-only">({problem})</span>}
    </span>
  </Tip>
);

/** No higher than the words beside it, so that no line moves as it comes. */
export const AttachedLabel = ({
  kind,
  look: { name, preview, isComing = false, problem },
}: {
  readonly kind: "attachment" | "capture";
  readonly look: AttachedLook;
}) => {
  const Icon = problem === undefined ? MENTION_ICONS[kind] : CircleAlertIcon;
  return (
    <Tip says={problem === undefined ? undefined : `${name}: ${problem}`}>
      <span
        className={cn(
          "inline-flex min-w-0 items-center gap-1",
          problem !== undefined ? "text-error-foreground" : isComing && "text-muted-foreground",
        )}
      >
        <span aria-hidden className="flex size-3.5 shrink-0 items-center justify-center overflow-hidden">
          {isComing ? (
            <Spinner size="xs" />
          ) : preview !== undefined && problem === undefined ? (
            <img src={preview} alt="" draggable={false} className="size-full rounded-xs object-cover" />
          ) : (
            <Icon className={cn("size-3", problem === undefined && "text-icon-muted")} />
          )}
        </span>
        <span className="self-baseline truncate">{name}</span>
        {(problem !== undefined || isComing) && <span className="sr-only">({problem ?? "uploading"})</span>}
      </span>
    </Tip>
  );
};

function AttachedHere({ mention: { kind, id, label } }: { readonly mention: Mention }) {
  const looks = useContext(AttachedLooksContext);
  const known = looks?.get(id);
  return (
    <AttachedLabel
      kind={kind === "capture" ? kind : "attachment"}
      look={known ?? { name: label, ...(looks === undefined ? {} : { problem: "Not attached" }) }}
    />
  );
}

export function MentionLabel({ mention }: { readonly mention: Mention }) {
  const renderOfPlugin = useContext(PluginMentionContext);
  const problemOf = useContext(MentionProblemContext);
  if (mention.plugin !== undefined) {
    return renderOfPlugin(mention, (look) => <Label {...look} />);
  }
  if (isAttached(mention)) {
    return <AttachedHere mention={mention} />;
  }
  const isFolder = mention.kind === "file" && isFolderPath(mention.id);
  const Icon = isFolder ? MENTION_ICONS.files : MENTION_ICONS[mention.kind];
  const problem = problemOf(mention);
  return (
    <Label
      title={mention.label}
      icon={<Icon className="text-icon-muted" />}
      {...(problem === undefined ? {} : { problem })}
    />
  );
}

/** The link of a mention that is copied. Pages can write one too: `copiedMentions` says which of them count. */
export const COPIED = "data-loft-mention";

/** Something of Loft in a text. */
export const MentionChip = ({
  mention,
  className,
  ...props
}: { readonly mention: Mention } & ComponentProps<"button">) => (
  <button
    type="button"
    className={mentionChip(cn("cursor-pointer select-text hover:bg-foreground/[0.14]", className))}
    {...{ [COPIED]: renderMention(mention) }}
    {...(mention.plugin === undefined && (mention.kind === "thread" || mention.kind === "project")
      ? carded(mention.kind, mention.id)
      : {})}
    {...props}
  >
    <MentionLabel mention={mention} />
  </button>
);
