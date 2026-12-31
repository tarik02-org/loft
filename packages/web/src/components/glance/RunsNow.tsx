import { useIsUnsure } from "@loft/client/connection/connection";
import type { Mention } from "@loft/domain/Mention";
import type { Thread } from "@loft/domain/Thread";
import type { Project } from "@loft/domain/Project";
import { carrying } from "@loft/plugin/kit/carried";
import { GlanceRow, GlanceRows } from "@loft/ui/glance";
import { Button } from "@loft/ui/button";
import { ElapsedTime } from "@loft/ui/parts";
import * as Elapsed from "@loft/utils/Elapsed";
import { CircleQuestionMarkIcon, MessagesSquareIcon, SquareIcon, SquareTerminalIcon, TerminalIcon } from "lucide-react";
import { useLasting } from "@loft/client/glance/useLasting";

import { environmentIn } from "@loft/client/equipment/environments";
import {
  useComputers,
  useEnvironments,
  useMachines,
  useRequests,
  useThreads,
  useWaits,
} from "@loft/client/queries/lists";
import { mentionOfTerminal } from "@loft/client/message/mentionable";
import { useCommandTerminals, useShells } from "@loft/client/queries/terminals";
import { useEndCall } from "@loft/client/queries/threads";
import { SilentFor } from "@loft/ui/SilentFor";
import { useThreadGlance } from "#/components/glance/GlanceContext.ts";
import { Marker } from "#/components/sidebar/marks.tsx";
import { isAtWork, lineageOf } from "@loft/client/thread/relatives";
import type { RunningCommand } from "@loft/client/thread/running";

/** What goes on for the thread: its commands, its subagents, and terminals that a person opened. */
export function RunsNow({ thread, project }: { readonly thread: Thread; readonly project: Project }) {
  const threads = useThreads();
  const requests = useRequests();
  const lists = { environments: useEnvironments(), machines: useMachines(), computers: useComputers() };
  const { commands, openThread, openCommand, openShell } = useThreadGlance();
  const end = useEndCall(thread.id);
  const shells = useShells(project.id) ?? [];
  const titleOf = ({ title, about }: RunningCommand) =>
    about === undefined ? title : about.titled(threads.find(({ id }) => id === about.threadId)?.title);
  const lasting = useLasting(commands);
  const terminals = useCommandTerminals(
    thread.id,
    lasting.flatMap(({ callId, about }) => (about === undefined ? [callId] : [])),
  );
  /** The thread that it is about, or the terminal that it runs in. One in the project's own files has none. */
  const mentionOf = ({ callId, about }: RunningCommand): Mention | undefined => {
    const other = threads.find(({ id }) => id === about?.threadId);
    const terminal = terminals.get(callId);
    return other !== undefined
      ? { kind: "thread", id: other.id, label: other.title }
      : terminal && mentionOfTerminal(terminal, shells);
  };
  const named = lasting.map((command) => ({
    callId: command.callId,
    title: titleOf(command),
    since: command.since,
    isLeft: command.isLeft,
    silence: command.silence,
    about: command.about,
    mention: mentionOf(command),
  }));
  const isUnsure = useIsUnsure();
  const atWork = lineageOf(thread, threads, requests, useWaits()).filter(isAtWork);
  const helpers = isUnsure ? [] : atWork;
  const needy = new Set<string | null>([
    ...helpers.flatMap(({ thread: { id }, mark }) => (mark === "needsYou" ? [id] : [])),
    ...named.flatMap(({ callId, silence }) => (silence?.isInteractive === true ? [callId] : [])),
  ]);
  const rows = [
    ...helpers.map(({ thread: { id, title }, mark }) => (
      <GlanceRow
        key={id}
        icon={<Marker mark={mark} />}
        detail={mark === "needsYou" ? "Needs you" : undefined}
        onCarry={carrying({ kind: "thread", id, label: title })}
        onClick={() => {
          openThread(id);
        }}
      >
        {title}
      </GlanceRow>
    )),
    ...named.map(({ callId, title, since, isLeft, silence, about, mention }) => (
      <GlanceRow
        key={callId}
        icon={
          silence?.isInteractive === true ? (
            <CircleQuestionMarkIcon aria-hidden className="text-warning" />
          ) : about === undefined ? (
            <TerminalIcon aria-hidden />
          ) : (
            <MessagesSquareIcon aria-hidden />
          )
        }
        detail={
          <>
            {silence === undefined ? (
              <ElapsedTime since={since} format={Elapsed.bySecond} />
            ) : silence.isInteractive ? (
              "Needs you"
            ) : (
              <SilentFor silence={silence} />
            )}
            {isLeft && (
              // The agent went on, so stopping that does not end it.
              <Button
                size="icon-micro"
                variant="ghost-muted"
                className="relative"
                aria-label={`Stop: ${title}`}
                disabled={end.isPending}
                onClick={() => {
                  end.mutate(callId, { failed: `Couldn't stop “${title}”` });
                }}
              >
                <SquareIcon />
              </Button>
            )}
          </>
        }
        onCarry={mention && carrying(mention)}
        onClick={() => {
          openCommand(callId);
        }}
      >
        {title}
      </GlanceRow>
    )),
    ...shells
      .filter(({ state }) => state === "running")
      .map(({ id, title, environmentId }) => (
        <GlanceRow
          key={id}
          icon={<SquareTerminalIcon aria-hidden />}
          detail={environmentIn(lists, environmentId).name}
          onCarry={carrying(mentionOfTerminal({ id, title }, shells))}
          onClick={() => {
            openShell(id);
          }}
        >
          {title}
        </GlanceRow>
      )),
  ];
  // Of several, only the first is seen until somebody unfolds the others.
  const inOrder = rows.toSorted((one, other) => Number(needy.has(other.key)) - Number(needy.has(one.key)));
  return <GlanceRows rows={inOrder} of="running" />;
}
