import { calledServer } from "@loft/client/connection/serverTitles";
import { answerOf, inputOf } from "@loft/client/timeline/callTexts";
import type { Call } from "@loft/client/timeline/callTexts";
import { serverCall } from "@loft/client/timeline/toolCalls";
import type { ScriptCall } from "@loft/domain/Thread";
import { Fold } from "@loft/ui/Fold";
import { FoldChevron } from "@loft/ui/FoldChevron";
import type * as Schema from "effect/Schema";
import { PlugIcon } from "lucide-react";
import { useContext } from "react";
import type { ReactNode } from "react";

import { TimelineContext } from "#/components/timeline/context.ts";
import { CallAnswer, CallArguments, visibleArguments } from "#/components/timeline/details/CallDetails.tsx";
import { SeenImages } from "#/components/timeline/details/SeenImages.tsx";

interface ServerCallProps {
  readonly name: string;
  readonly input: ReadonlyArray<readonly [name: string, value: Schema.Json]>;
  readonly output: string;
  readonly isError: boolean;
}

/** A call to a tool that is not Loft's own: whose it is, what it was sent, and what came back. */
function ServerCallDetails({ name, input, output, isError }: ServerCallProps) {
  const { server = "", tool = name } = serverCall(name) ?? {};
  const shownInput = visibleArguments(input);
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
      <CallArguments input={shownInput} hasAbove />
      <CallAnswer output={output} isError={isError} hasAbove />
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
