import { showHidden } from "@loft/domain/hiddenText";
import type { PluginTarget } from "@loft/domain/Mention";
import { OpenMentionContext } from "@loft/ui/MentionChip";
import type { CallRowLook } from "@loft/plugin/web/Looks";
import { callRowOf, callViewOf, mentionOf, usePlugins } from "#/plugins/plugins.ts";
import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import * as Effect from "effect/Effect";
import { CopyIcon, SquareIcon, TerminalIcon } from "lucide-react";
import { useContext, useRef } from "react";
import type { SyntheticEvent } from "react";

import { ContextMenu, selectionIn } from "@loft/ui/ContextMenu";
import { copyText, textFrom } from "@loft/ui/copying";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import { Fold } from "@loft/ui/Fold";
import { RowTimestamp } from "@loft/ui/parts";
import { cn } from "@loft/ui/utils";
import { SilentFor } from "@loft/ui/SilentFor";
import { LeaveRow, leavesIn } from "#/components/requests/LeaveRow.tsx";
import { TimelineContext } from "#/components/timeline/context.ts";
import { RowIcon } from "@loft/ui/RowIcon";
import { useReferring } from "#/components/timeline/useReferring.ts";
import { WorkDetails } from "#/components/timeline/WorkDetails.tsx";
import { isCutWork, useThreadId, wholeWork } from "@loft/client/thread/longParts";
import { useEndCall } from "@loft/client/queries/threads";
import { isByItself } from "@loft/client/timeline/pluginCalls";
import { answerOf, argumentIn, outputIn, quotedEnd, saysMore, thoughtIn } from "@loft/client/timeline/callTexts";
import type { Picked } from "@loft/client/timeline/callTexts";
import type { Work } from "@loft/client/timeline/row";
import { isInWorkspace, textIn, threadOf } from "@loft/client/timeline/toolCalls";
import { useTitleOf } from "@loft/client/queries/broughtThreads";
import { isRefused, kindOf, workLabel } from "@loft/client/timeline/toolLabels";
import { lookOf } from "@loft/client/timeline/toolLooks";
import * as RowId from "@loft/client/timeline/rowId";
import { viewEntries } from "#/components/view/viewEntries.ts";
import { ViewContext } from "#/components/view/viewHere.ts";
import { LogRow, RowChevron } from "@loft/ui/LogRow";

const stop = (event: SyntheticEvent) => {
  event.stopPropagation();
};

interface WorkRowProps {
  readonly work: Work;
  /** Whether it is open by itself, until somebody shuts it. */
  readonly isOpen?: boolean | undefined;
}

/** One call or thought, and under it what an approver said to it. */
export const WorkRow = ({ work, isOpen = false }: WorkRowProps) => (
  <>
    {isByItself(work) ? <LookedWork work={work} isOpen={isOpen} /> : <OneWork work={work} isOpen={isOpen} />}
    {leavesIn(work.answered).map(
      (leave) =>
        leave.answer.approver !== undefined && (
          <div key={leave.id} data-anchor={leave.id}>
            <LeaveRow of={leave} />
          </div>
        ),
    )}
  </>
);

export function useCallAction(target: PluginTarget | undefined) {
  const open = useContext(OpenMentionContext);
  const { contributed } = usePlugins();
  if (target === undefined || open === undefined) {
    return {};
  }
  const { CallAction: Action, CallPreview: Preview } = mentionOf(contributed, target) ?? {};
  return {
    preview:
      Preview === undefined ? undefined : (
        <PluginBoundary plugin={target.plugin} instead={null}>
          <Preview key={target.id} id={target.id} />
        </PluginBoundary>
      ),
    button:
      Action === undefined ? undefined : (
        <PluginBoundary plugin={target.plugin} instead={null}>
          <Action
            id={target.id}
            open={() => {
              open(target);
            }}
          />
        </PluginBoundary>
      ),
  };
}

/** A call that stands by itself, as its plugin draws the row. */
function LookedWork({ work, isOpen }: WorkRowProps) {
  const { contributed } = usePlugins();
  const plain = <OneWork work={work} isOpen={isOpen} />;
  const { content } = work;
  const known = content._tag === "Call" ? callRowOf(contributed, content.call.name) : undefined;
  return known === undefined || content._tag !== "Call" ? (
    plain
  ) : (
    <PluginBoundary plugin={known.plugin} instead={plain}>
      <known.Row call={content.call} answer={answerOf(content)}>
        {(look) => <OneWork work={work} isOpen={isOpen} look={look} />}
      </known.Row>
    </PluginBoundary>
  );
}

const LookLabel = ({ title, summary, state }: CallRowLook) => (
  <p data-find="" className="flex w-full min-w-0 items-baseline gap-2 text-sm leading-relaxed">
    <span className="shrink-0 font-medium text-foreground">{showHidden(title)}</span>
    <span className="min-w-0 truncate">{showHidden(summary)}</span>
    {state !== undefined && <span className="shrink-0 text-xs text-muted-foreground">{state}</span>}
  </p>
);

/** It opens on what it did. */
function OneWork({ work, isOpen = false, look }: WorkRowProps & { readonly look?: CallRowLook }) {
  const { hasEnvironments, open, openTerminal, selected: selectedParts } = useContext(TimelineContext);
  const element = useRef<HTMLDivElement>(null);
  const refer = useReferring();
  const toggles = isOpen ? RowId.shut(work.id) : work.id;
  const expanded = open.has(toggles) !== isOpen;
  const viewHere = useContext(ViewContext);
  const usual = workLabel(work, useTitleOf(threadOf(work)));
  const label =
    look === undefined
      ? usual
      : showHidden([`${look.title}: ${look.summary}`, look.state].filter((part) => part !== undefined).join(", "));
  const thought = work.content._tag === "Thought";
  const failed = work.status === "failed";
  const refused = failed && isRefused(work.content);
  const { content } = work;
  const { contributed } = usePlugins();
  const hasPluginView = content._tag === "Call" && callViewOf(contributed, content.call.name) !== undefined;
  const { button, preview } = useCallAction(content._tag === "Call" ? content.callLink : undefined);
  const threadId = useThreadId();
  const end = useEndCall(threadId);
  /** Something of it, once all of that is here. */
  const whole = (pick: Picked): string | Promise<string> => {
    const wholeOf = (one: Work) => pick(one.content) ?? "";
    return isCutWork(work) ? wholeWork(threadId, work).then(wholeOf) : wholeOf(work);
  };
  const copyEntry = (name: string, pick: Picked) => ({
    label: name,
    icon: CopyIcon,
    onSelect: () => {
      copyText(whole(pick));
    },
  });
  /** For words that are selected in it. */
  const selectionEntries = (): ReadonlyArray<MenuEntry> => {
    const words = selectionIn(element.current);
    const parts = words === "" ? [] : selectedParts();
    if (parts.length === 0) {
      return [];
    }
    const { cite, forward, link, more } = refer(parts);
    const copy = {
      label: "Copy selection",
      icon: CopyIcon,
      onSelect: () => {
        copyText(words);
      },
    };
    return [copy, link, cite, forward, ...more, "separator"];
  };
  const entries = (): ReadonlyArray<MenuEntry> => {
    if (content._tag === "Thought") {
      return [
        ...selectionEntries(),
        copyEntry("Copy thought", thoughtIn),
        "separator",
        ...viewEntries(work, viewHere.getState()),
      ];
    }
    const { command, path, code } = content.call.arguments;
    const output = outputIn(content);
    const answered = content.answer;
    const { cite, forward } = refer([
      {
        source:
          answered === undefined
            ? undefined
            : {
                place: { _tag: "Call", position: answered.position, callId: content.call.callId },
                path: "/text",
              },
        text: Effect.map(
          textFrom(() => whole(outputIn)),
          quotedEnd,
        ),
      },
    ]);
    return [
      ...selectionEntries(),
      typeof command === "string" && copyEntry("Copy command", argumentIn("command")),
      typeof code === "string" && copyEntry("Copy script", argumentIn("code")),
      typeof path === "string" && copyEntry("Copy path", argumentIn("path")),
      output !== "" && copyEntry("Copy output", outputIn),
      "separator",
      output !== "" && { ...cite, label: "Cite output" },
      output !== "" && forward !== false && { ...forward, label: "Forward output…" },
      content.goesOn === true && {
        label: "Stop",
        icon: SquareIcon,
        onSelect: () => {
          end.mutate(content.call.callId, { failed: "Couldn't stop it" });
        },
      },
      lookOf(content.call.name).hasTerminal === true &&
        !isInWorkspace(textIn(content.call, "at"), hasEnvironments) && {
          label: "Open terminal",
          icon: TerminalIcon,
          onSelect: () => {
            openTerminal(content.call.callId);
          },
        },
      "separator",
      ...viewEntries(work, viewHere.getState()),
    ];
  };
  return (
    <ContextMenu entries={entries} render={<div ref={element} />}>
      <LogRow
        name={failed && !refused ? `${label}, tool call failed` : label}
        expanded={expanded}
        onPress={() => {
          open.toggle(toggles);
        }}
        icon={look?.icon ?? <RowIcon name={refused ? "ban" : kindOf(work).icon} failed={failed} />}
        label={
          look !== undefined ? (
            <LookLabel {...look} />
          ) : (
            <p className="flex w-full min-w-0 items-baseline gap-1.5 text-sm leading-relaxed">
              <span
                className="min-w-0 flex-1 truncate text-secondary-label"
                data-find={saysMore(work) || hasPluginView ? "" : undefined}
              >
                {thought && expanded ? (work.status === "running" ? "Thinking" : "Thought") : label}
              </span>
            </p>
          )
        }
        hasAction={button !== undefined || look?.actions !== undefined}
        preview={preview}
        trailing={
          <>
            {content._tag === "Call" && content.silence !== undefined && (
              <span className="text-xs leading-6 text-muted-foreground">
                <SilentFor silence={content.silence} />
              </span>
            )}
            <RowTimestamp at={work.at} className={cn("leading-6", preview !== undefined && "pointer-events-none!")} />
            {button}
            {look?.actions !== undefined && (
              // A press on one is none on the row, and a finger meets the one it aims at.
              <span
                role="presentation"
                className="flex shrink-0 items-center pointer-coarse:gap-2 *:pointer-coarse:after:min-w-9"
                onClick={stop}
              >
                {look.actions}
              </span>
            )}
            <span
              aria-hidden
              className={cn(
                "flex size-4 shrink-0 items-center justify-center",
                !expanded &&
                  "opacity-0 transition-opacity group-focus-within/timeline-row:opacity-100 group-hover/timeline-row:opacity-100 pointer-coarse:opacity-100",
              )}
            >
              <RowChevron isOpen={expanded} />
            </span>
          </>
        }
      >
        <Fold open={expanded}>
          <WorkDetails work={work} />
        </Fold>
      </LogRow>
    </ContextMenu>
  );
}
