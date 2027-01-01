import { loft } from "@loft/client/connection/rpc";
import { instructionsKey, useContextPart, useThreadContext } from "@loft/client/queries/context";
import { useFollowed } from "@loft/client/queries/followed";
import { useProjects } from "@loft/client/queries/lists";
import { useSettingsFor } from "@loft/client/queries/together";
import { useThreadUsage } from "@loft/client/queries/usage";
import type * as Project from "@loft/domain/Project";
import type * as Thread from "@loft/domain/Thread";
import { ToolListJson, tokensIn } from "@loft/domain/ThreadContext";
import type { ContextPart, PendingInstructions } from "@loft/domain/ThreadContext";
import type { ThreadUsage } from "@loft/domain/Usage";
import { usePaneSize, useView, useViewSet } from "@loft/plugin/client/view";
import { Highlighted } from "@loft/ui/Highlighted";
import { SidePane } from "@loft/ui/SidePane";
import { Tip } from "@loft/ui/Tip";
import { Disclosure, DisclosurePanel, DisclosureTrigger } from "@loft/ui/disclosure";
import { State } from "@loft/ui/notes";
import { ListOutline, Outline, OutlineBar } from "@loft/ui/Outline";
import { cn } from "@loft/ui/utils";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ChevronRightIcon } from "lucide-react";
import { useCallback } from "react";
import type { ReactNode } from "react";

import { CONVERSATION, ConversationView, SummaryView, isKind } from "#/components/context/ConversationView.tsx";
import { PaneHead, Words } from "@loft/ui/Pane";
import { ReadPart } from "@loft/ui/ReadPart";
import { aboutTokens, groupsOf, shareLabel } from "@loft/client/context/contextParts";
import type { ContextGroup, ContextRow } from "@loft/client/context/contextParts";
import { Looked } from "#/components/handover/Looked.tsx";
import { allTokens } from "@loft/domain/usageWords";

const decodeTools = Schema.decodeUnknownOption(ToolListJson);
const Opened = Schema.NullOr(Schema.String);

const COLORS: Record<ContextGroup["name"], string> = {
  Instructions: "bg-primary",
  Tools: "bg-info",
  Messages: "bg-muted-foreground",
};

interface FilledProps {
  readonly groups: ReadonlyArray<ContextGroup>;
  readonly estimated: number;
  readonly usage: Pick<ThreadUsage, "context" | "window">;
}

/** What takes how much of the window. The whole is as the model has counted it, once it has. */
function Filled({ groups, estimated, usage: { context, window } }: FilledProps) {
  const taken = context ?? estimated;
  const count = context === null ? aboutTokens : allTokens;
  return (
    <div className="grid shrink-0 gap-2 border-b px-3 py-2.5">
      <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs tabular-nums">
        <span className="font-medium">
          {count(taken)}
          {window === null ? "" : ` of ${allTokens(window)}`} tokens
        </span>
        {window !== null && <span className="text-muted-foreground">{count(Math.max(0, window - taken))} left</span>}
      </p>
      <div
        aria-hidden
        className="flex h-1.5 gap-px overflow-hidden rounded-full bg-muted-foreground/20 forced-colors:outline"
      >
        {groups.map(({ name, tokens }) => (
          <span
            key={name}
            className={cn("min-w-0.5", COLORS[name])}
            style={{ width: `${(tokens / Math.max(1, estimated)) * Math.min(1, taken / (window ?? taken)) * 100}%` }}
          />
        ))}
      </div>
    </div>
  );
}

function Tools({ text }: { readonly text: string }) {
  const { has, toggle } = useViewSet("tools");
  const tools = Option.getOrElse(decodeTools(text), () => []);
  return (
    <ul className="grid gap-1">
      {tools.map(({ name, description, parameters }) => (
        <li key={name}>
          <Disclosure
            open={has(name)}
            onOpenChange={() => {
              toggle(name);
            }}
          >
            <DisclosureTrigger className="group flex w-full items-center gap-1.5 rounded-md py-1 text-start font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <ChevronRightIcon
                aria-hidden
                className="size-3.5 shrink-0 text-muted-foreground transition-transform group-aria-expanded:rotate-90 motion-reduce:transition-none"
              />
              <span className="min-w-0 truncate">{name}</span>
            </DisclosureTrigger>
            <DisclosurePanel>
              <div className="grid gap-2 ps-5 pb-2">
                <p className="text-xs whitespace-pre-wrap text-muted-foreground">{description}</p>
                <div className="rounded-lg bg-muted/50 px-3 py-2">
                  <Words>
                    <Highlighted code={JSON.stringify(parameters, null, 2)} language="json" />
                  </Words>
                </div>
              </div>
            </DisclosurePanel>
          </Disclosure>
        </li>
      ))}
    </ul>
  );
}

const PROBLEMS = { failed: "it failed", slow: "it took too long" } as const;

/** What a row has to say beside its size; nothing for what is as usual. */
function stateOf({ problem, state, size }: ContextPart): ReactNode {
  if (problem !== null) {
    return (
      <State tone="warning">
        {size === 0 ? "Left out" : "Not renewed"}: {PROBLEMS[problem]}
      </State>
    );
  }
  return state === "deferred" ? (
    <State tone="quiet">Loaded when needed</State>
  ) : state === "summedUp" ? (
    <State tone="quiet">Compacted</State>
  ) : undefined;
}

const canRead = ({ part, kind, pending }: ContextRow) =>
  kind !== undefined || pending !== undefined || (part !== undefined && part.size > 0);

interface RowProps {
  readonly row: ContextRow;
  readonly whole: number;
  readonly isOpen: boolean;
  readonly onOpen: () => void;
}

const PRESSED =
  "cursor-pointer text-start outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";
const LOOK = "grid min-h-8 w-full grid-cols-[minmax(0,1fr)_auto_2.25rem] items-baseline gap-x-2 rounded-lg px-2 py-1.5";

function Row({ row, whole, isOpen, onOpen }: RowProps) {
  const { title, tokens = 0, isCounted, part, pending } = row;
  // Of what the thread shows itself it is only how many there are.
  const [count, detail] = part === undefined && pending === undefined ? [row.detail] : [undefined, row.detail];
  const state =
    pending !== undefined ? <State tone="quiet">{detail}</State> : part === undefined ? undefined : stateOf(part);
  const shownDetail = pending === undefined ? detail : undefined;
  const line = (
    <>
      <Tip says={title} whenCut>
        <span className="truncate text-sm">
          {title}
          {count !== undefined && <span className="ms-2 text-xs text-muted-foreground tabular-nums">{count}</span>}
        </span>
      </Tip>
      <span className={cn("text-end text-xs tabular-nums", !isCounted && "text-muted-foreground")}>
        {tokens > 0 && aboutTokens(tokens)}
      </span>
      <span className="text-end text-xs text-muted-foreground tabular-nums">
        {isCounted && tokens > 0 && shareLabel(tokens, whole)}
      </span>
      {(shownDetail !== undefined || state !== undefined) && (
        <span className="col-span-full flex flex-wrap gap-x-3 text-xs text-muted-foreground">
          {shownDetail !== undefined && <span className="min-w-0 truncate">{shownDetail}</span>}
          {state}
        </span>
      )}
    </>
  );
  return canRead(row) ? (
    <button
      type="button"
      aria-current={isOpen}
      className={cn(
        LOOK,
        PRESSED,
        // Where it covers the list, none is open there.
        isOpen && "@2xl:bg-accent",
      )}
      onClick={onOpen}
    >
      {line}
    </button>
  ) : (
    <div className={LOOK}>{line}</div>
  );
}

interface GroupHeadProps extends Pick<ContextGroup, "name" | "tokens"> {
  readonly whole: number;
  readonly isOpen: boolean;
  /** For one that can be looked at as a whole. */
  readonly onOpen: (() => void) | undefined;
}

function GroupHead({ name, tokens, whole, isOpen, onOpen }: GroupHeadProps) {
  const line = (
    <>
      <span aria-hidden className={cn("size-2 rounded-full", COLORS[name])} />
      <span className="flex-1 text-start">{name}</span>
      <span className="tabular-nums">{aboutTokens(tokens)}</span>
      <span className="w-9 text-end tabular-nums">{shareLabel(tokens, whole)}</span>
    </>
  );
  const look = "flex h-7 w-full items-center gap-1.5 rounded-lg px-2";
  return (
    <h2 className="pt-2 text-xs font-medium text-muted-foreground">
      {onOpen === undefined ? (
        <span className={look}>{line}</span>
      ) : (
        <button
          type="button"
          aria-current={isOpen}
          className={cn(look, PRESSED, isOpen && "@2xl:bg-accent")}
          onClick={onOpen}
        >
          {line}
        </button>
      )}
    </h2>
  );
}

interface PartViewProps {
  readonly threadId: Thread.ThreadId;
  readonly row: ContextRow;
  readonly part: ContextPart;
  readonly onBack: () => void;
}

function PartView({ threadId, row: { title, detail, tokens = 0 }, part, onBack }: PartViewProps) {
  const { data, error } = useContextPart(threadId, part);
  return (
    <>
      <PaneHead
        title={title}
        detail={detail}
        size={aboutTokens(tokens)}
        text={data}
        back={{ label: "Back to all parts", onBack }}
      />
      <div className="min-h-0 flex-1 overflow-auto overscroll-y-contain p-3">
        <ReadPart data={data} error={error}>
          {(read) =>
            part.place === "tools" ? (
              <Tools text={read} />
            ) : (
              <Looked way={part.handover?.way} plain={<Words>{read}</Words>}>
                {({ Part }) => Part && <Part text={read} details={part.handover?.details} />}
              </Looked>
            )
          }
        </ReadPart>
      </div>
    </>
  );
}

function PendingInstructionsView({
  pending,
  onBack,
}: {
  readonly pending: PendingInstructions;
  readonly onBack: () => void;
}) {
  return (
    <>
      <PaneHead
        title={pending.cleared ? "Instructions cleared" : "Instructions updated"}
        detail="Will apply on the next turn"
        size={aboutTokens(tokensIn(pending.text))}
        text={pending.text}
        back={{ label: "Back to all parts", onBack }}
      />
      <div className="min-h-0 flex-1 overflow-auto overscroll-y-contain p-3">
        <Words>{pending.text}</Words>
      </div>
    </>
  );
}

interface ContextPanelProps {
  readonly threadId: Thread.ThreadId;
  readonly projectId: Project.ProjectId;
  /** Whether it is in sight: it follows the thread only then. */
  readonly shown: boolean;
}

/** The outline of it: how full it is, and its parts. */
const ContextOutline = () => (
  <div className="flex size-full flex-col bg-background text-sm">
    <Outline className="grid gap-3 border-b px-3 py-4">
      <OutlineBar letters={22} />
      <span aria-hidden className="outline-bar w-full" />
    </Outline>
    <ListOutline className="pt-3" />
  </div>
);

/** All that the agent of a thread has in its context, as it was given, part by part. */
export function ContextPanel({ threadId, projectId, shown }: ContextPanelProps) {
  /** How far the thread has come. */
  const last = useFollowed({
    // An effect follows it anew if it is another one.
    stream: useCallback(() => loft["context.follow"]({ threadId }), [threadId]),
    take: (_before: number | undefined, now) => now,
    isShown: shown,
  });
  const project = useProjects().find(({ id }) => id === projectId);
  const settings = useSettingsFor(project ?? { parentId: null });
  const instructions = project === undefined ? "" : instructionsKey(settings.instructions);
  const { data: context, error } = useThreadContext(threadId, last, instructions);
  const usage = useThreadUsage(threadId, last === undefined ? undefined : [last]) ?? { context: null, window: null };
  const [chosen, setChosen] = useView("open", Opened, null);
  const size = usePaneSize("context");
  if (error !== null) {
    return (
      <p role="alert" className="p-8 text-center text-sm text-error-foreground">
        {error.message}
      </p>
    );
  }
  if (context === undefined) {
    return <ContextOutline />;
  }
  const groups = groupsOf(context);
  const estimated = groups.reduce((sum, { tokens }) => sum + tokens, 0);
  const readable = groups.flatMap(({ rows }) => rows).filter(canRead);
  const said = chosen === CONVERSATION || isKind(chosen) ? chosen : undefined;
  const picked = said === undefined ? readable.find(({ key }) => key === chosen) : undefined;
  const isPicked = said !== undefined || picked !== undefined;
  // Beside the list there is always one to read.
  const open = picked ?? (said === undefined ? readable.find(({ part }) => part !== undefined) : undefined);
  const isOpen = ({ key }: ContextRow) => key === (said ?? open?.key);
  const onBack = () => {
    setChosen(null);
  };
  return (
    <div className="@container flex size-full min-w-0 flex-col bg-background text-sm">
      <Filled groups={groups} estimated={estimated} usage={usage} />
      <div className="flex min-h-0 flex-1">
        <SidePane
          label="Width of the list"
          side="start"
          size={size}
          usual={320}
          least={240}
          // Where there is no room for both, the list is all there is, or what was chosen in it.
          className={cn(
            "min-w-0 @max-2xl:w-full! @max-2xl:border-e-0 @max-2xl:[&>[role=separator]]:hidden",
            isPicked && "@max-2xl:hidden",
          )}
        >
          <nav
            aria-label="Parts of the context"
            className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-1 pb-3 select-none"
          >
            {!context.parts.some(({ place }) => place === "instructions") && (
              <p className="px-2 pt-3 text-xs text-muted-foreground">
                Instructions and tools appear here after the next message.
              </p>
            )}
            {groups.map(({ name, tokens, rows }) => (
              <section key={name} aria-label={name}>
                <GroupHead
                  name={name}
                  tokens={tokens}
                  whole={estimated}
                  isOpen={said === CONVERSATION}
                  onOpen={
                    name === "Messages"
                      ? () => {
                          setChosen(CONVERSATION);
                        }
                      : undefined
                  }
                />
                {rows.map((row) => (
                  <Row
                    key={row.key}
                    row={row}
                    whole={estimated}
                    isOpen={isOpen(row)}
                    onOpen={() => {
                      setChosen(row.key);
                    }}
                  />
                ))}
              </section>
            ))}
          </nav>
        </SidePane>
        {(said !== undefined || open?.part !== undefined || open?.pending !== undefined) && (
          <section
            key={said ?? open?.key}
            aria-label={said === undefined ? open?.title : "Thread"}
            className={cn("min-w-0 flex-1 flex-col @2xl:flex", isPicked ? "flex" : "hidden")}
          >
            {said !== undefined ? (
              <ConversationView
                threadId={threadId}
                chosen={said}
                rows={groups.find(({ name }) => name === "Messages")?.rows ?? []}
                whole={estimated}
                isSummedUp={context.summedUp > 0}
                isShown={shown}
                onOpen={setChosen}
                onBack={onBack}
              />
            ) : open?.pending !== undefined ? (
              <PendingInstructionsView pending={open.pending} onBack={onBack} />
            ) : open?.part?.place === "summary" ? (
              <SummaryView
                threadId={threadId}
                row={open}
                part={open.part}
                whole={estimated}
                isShown={shown}
                onOpen={setChosen}
                onBack={onBack}
              />
            ) : open?.part === undefined ? undefined : (
              <PartView threadId={threadId} row={open} part={open.part} onBack={onBack} />
            )}
          </section>
        )}
      </div>
    </div>
  );
}
