import { showHidden } from "@loft/domain/hiddenText";
import type { ScriptCall } from "@loft/domain/Thread";
import type * as Schema from "effect/Schema";
import { PlugIcon } from "lucide-react";
import { useContext } from "react";
import type { ReactNode } from "react";

import { FoldChevron } from "@loft/ui/FoldChevron";
import { Fold } from "@loft/ui/Fold";
import { Highlighted } from "@loft/ui/Highlighted";
import { cn } from "@loft/ui/utils";
import { TimelineContext } from "#/components/timeline/context.ts";
import { answerOf, inputOf, readable } from "@loft/client/timeline/callTexts";
import type { Call } from "@loft/client/timeline/callTexts";
import { SeenImages } from "#/components/timeline/details/SeenImages.tsx";
import { serverCall } from "@loft/client/timeline/toolCalls";
import { calledServer } from "@loft/client/connection/serverTitles";

interface ServerCallProps {
  readonly name: string;
  readonly input: ReadonlyArray<readonly [name: string, value: Schema.Json]>;
  readonly output: string;
  readonly isError: boolean;
}

/** A call to a tool that is not Loft's own: whose it is, what it was sent, and what came back. */
function ServerCallDetails({ name, input, output, isError }: ServerCallProps) {
  const { server = "", tool = name } = serverCall(name) ?? {};
  const answer = readable(output);
  return (
    <div className="my-1 overflow-hidden rounded-lg border border-border bg-code text-(length:--font-size-code,var(--text-xs)) select-text">
      <div className="flex items-center gap-2 bg-foreground/5 px-3 py-1.5">
        <PlugIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate">
          <span className="font-medium">{calledServer(server)}</span>
          <span className="text-muted-foreground"> · MCP server · </span>
          <span className="font-mono">{tool}</span>
        </span>
      </div>
      {input.length > 0 && (
        <dl
          aria-label="Arguments"
          className="grid max-h-80 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 overflow-y-auto border-t border-border px-3 py-1.5 font-mono"
        >
          {input.map(([key, value]) => (
            <div key={key} className="contents">
              <dt className="text-muted-foreground">{showHidden(key)}</dt>
              <dd data-find="" className="wrap-anywhere whitespace-pre-wrap">
                {showHidden(typeof value === "string" ? value : JSON.stringify(value, null, 2))}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {answer.text !== "" && (
        <section
          aria-label="Answer"
          data-find=""
          data-answer=""
          className={cn(
            "max-h-80 overflow-auto border-t border-border px-3 py-1.5 font-mono wrap-anywhere whitespace-pre-wrap",
            isError ? "text-destructive" : "text-foreground/85",
          )}
        >
          {answer.language === "json" ? <Highlighted code={answer.text} language="json" /> : answer.text}
        </section>
      )}
    </div>
  );
}

/** The same of a call that the agent made itself. */
export const ServerDetails = ({ content }: { readonly content: Call }) => (
  <ServerCallDetails
    name={content.call.name}
    input={Object.entries(content.call.arguments)}
    output={answerOf(content)}
    isError={content.result?.isError === true && content.result.stopped !== true}
  />
);

/** A call of a script that opens: on what only the script got from a server, and on the images that nobody was shown. */
export function OpenedScriptCall({ call, children }: { readonly call: ScriptCall; readonly children: ReactNode }) {
  const { open: opened } = useContext(TimelineContext);
  const open = opened.has(call.callId);
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        className="flex h-6 w-full cursor-pointer items-center gap-2 px-3 text-start hover:bg-foreground/5"
        onClick={() => {
          opened.toggle(call.callId);
        }}
      >
        {children}
        <FoldChevron isOpen={open} className="size-3 shrink-0 text-muted-foreground" />
      </button>
      <Fold open={open}>
        <div className="px-3 pb-1">
          {serverCall(call.name) !== undefined && (
            <ServerCallDetails
              name={call.name}
              input={inputOf(call)}
              output={call.error ?? call.output ?? ""}
              isError={call.error !== null}
            />
          )}
          <SeenImages images={call.images} />
        </div>
      </Fold>
    </>
  );
}
