import { CheckIcon, SquareIcon, XIcon } from "lucide-react";
import { useContext } from "react";

import { Badge } from "@loft/ui/badge";
import { pluginCallOf } from "@loft/client/timeline/pluginCalls";
import { Spinner } from "@loft/ui/spinner";
import { Tip } from "@loft/ui/Tip";
import { cn } from "@loft/ui/utils";
import { TimelineContext } from "#/components/timeline/context.ts";
import { answerOf } from "@loft/client/timeline/callTexts";
import type { Call } from "@loft/client/timeline/callTexts";
import { CollapsibleCommand } from "#/components/timeline/details/CollapsibleCommand.tsx";
import { Output } from "@loft/ui/Output";
import { OpenedScriptCall } from "#/components/timeline/details/ServerCallDetails.tsx";
import { isInWorkspace, serverCall, textIn, textInJson } from "@loft/client/timeline/toolCalls";
import { scriptCallLabel } from "@loft/client/timeline/toolLabels";
import { lookOf } from "@loft/client/timeline/toolLooks";

const CALL_ICONS = { running: undefined, done: CheckIcon, failed: XIcon, stopped: SquareIcon } as const;

export function ScriptDetails({ content }: { readonly content: Call }) {
  const { hasEnvironments, openTerminal } = useContext(TimelineContext);
  const { name } = content.call;
  const badges = pluginCallOf(name)?.looks.scripts?.[name]?.(content.call) ?? [];
  const output = answerOf(content).trimEnd();
  return (
    <div className="my-1 overflow-hidden rounded-lg border border-border bg-code text-(length:--font-size-code,var(--text-xs)) select-text">
      {badges.length > 0 && (
        <div className="flex flex-wrap gap-1 bg-foreground/5 px-3 pt-1.5">
          {badges.map((badge) => (
            <Badge
              key={badge}
              data-find=""
              variant="secondary"
              size="sm"
              className="h-auto max-w-full py-0.5 wrap-anywhere whitespace-normal sm:h-auto"
            >
              {badge}
            </Badge>
          ))}
        </div>
      )}
      <div className="flex bg-foreground/5 px-3 py-1.5">
        <CollapsibleCommand of={content} code={(textIn(content.call, "code") ?? "").trim()} language="javascript" />
      </div>
      {content.calls.length > 0 && (
        <ul aria-label="Its calls" className="max-h-96 overflow-y-auto border-t border-border py-1">
          {content.calls.map((call) => {
            const Icon = CALL_ICONS[call.state];
            const row = (
              <>
                <span className="flex size-3.5 shrink-0 items-center justify-center text-muted-foreground">
                  {Icon === undefined ? (
                    <Spinner size="xs" aria-label="Running" />
                  ) : (
                    <Icon
                      aria-label={call.state}
                      className={cn("size-3", call.state === "failed" && "text-destructive")}
                    />
                  )}
                </span>
                <span className="min-w-0 flex-1 truncate font-mono text-foreground/85">{scriptCallLabel(call)}</span>
                {call.error !== null && (
                  <Tip says={call.error}>
                    <span className="max-w-1/2 truncate text-destructive">{call.error.trim().split("\n").at(-1)}</span>
                  </Tip>
                )}
              </>
            );
            return (
              <li key={call.callId}>
                {lookOf(call.name).hasTerminal === true &&
                !isInWorkspace(textInJson(call.input, "at"), hasEnvironments) ? (
                  <Tip says="Open its terminal">
                    <button
                      type="button"
                      className="flex h-6 w-full cursor-pointer items-center gap-2 px-3 text-start hover:bg-foreground/5"
                      onClick={() => {
                        openTerminal(call.callId);
                      }}
                    >
                      {row}
                    </button>
                  </Tip>
                ) : serverCall(call.name) === undefined && call.images === undefined ? (
                  <div className="flex h-6 items-center gap-2 px-3">{row}</div>
                ) : (
                  <OpenedScriptCall call={call}>{row}</OpenedScriptCall>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {output !== "" && (
        <section
          aria-label="Output"
          className="border-t border-border px-3 py-1.5 font-mono wrap-anywhere whitespace-pre-wrap"
        >
          <Output text={output} of={content.call} />
        </section>
      )}
    </div>
  );
}
