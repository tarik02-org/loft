import { useContext } from "react";
import type { ComponentType } from "react";

import { showHidden } from "@loft/domain/hiddenText";
import { within } from "@loft/ui/kept";
import type { Toggles } from "@loft/ui/kept";
import { Markdown } from "@loft/ui/Markdown";
import { LeaveLine, leavesIn } from "#/components/requests/LeaveRow.tsx";
import { TimelineContext } from "#/components/timeline/context.ts";
import { answerOf } from "@loft/client/timeline/callTexts";
import type { Call } from "@loft/client/timeline/callTexts";
import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import { CallDetails } from "#/components/timeline/details/CallDetails.tsx";
import { ChangeDetails } from "#/components/timeline/details/ChangeDetails.tsx";
import { CommandDetails } from "#/components/timeline/details/CommandDetails.tsx";
import { FileDetails } from "#/components/timeline/details/FileDetails.tsx";
import { LookDetails } from "#/components/timeline/details/LookDetails.tsx";
import { ScriptDetails } from "#/components/timeline/details/ScriptDetails.tsx";
import { ServerDetails } from "#/components/timeline/details/ServerCallDetails.tsx";
import { SeenImages } from "#/components/timeline/details/SeenImages.tsx";
import { OtherThread } from "#/components/timeline/details/OtherThread.tsx";
import { StartedProject } from "#/components/timeline/details/StartedProject.tsx";
import { ThreadSearchDetails } from "#/components/timeline/details/ThreadSearchDetails.tsx";
import { callViewOf, usePlugins } from "#/plugins/plugins.ts";
import { LogDetails } from "@loft/ui/LogRow";
import { useWholeWork } from "@loft/client/thread/longParts";
import type { Work } from "@loft/client/timeline/row";
import { lookOf } from "@loft/client/timeline/toolLooks";
import type { Details } from "@loft/client/timeline/toolLooks";

interface DetailsProps {
  readonly content: Call;
  /** For the code in its texts. The names begin with the ID of the row, as it is told of no others: see `openIn`. */
  readonly wraps: Toggles;
}

const DETAILS: Readonly<Record<Details, ComponentType<DetailsProps>>> = {
  command: CommandDetails,
  script: ScriptDetails,
  look: LookDetails,
  search: ThreadSearchDetails,
  file: FileDetails,
  change: ChangeDetails,
  project: StartedProject,
  thread: OtherThread,
  server: ServerDetails,
  call: CallDetails,
};

/** All of what an opened row is about, read as it opens. */
export function WorkDetails({ work: given }: { readonly work: Work }) {
  const { work, isPartial } = useWholeWork(given, true);
  return (
    <div data-partial={isPartial ? "" : undefined}>
      <AllOf work={work} />
    </div>
  );
}

function AllOf({ work: { id, status, content, askedBy, answered } }: { readonly work: Work }) {
  const { open } = useContext(TimelineContext);
  const { contributed } = usePlugins();
  if (content._tag === "Thought") {
    return (
      <LogDetails look="text" grows={status === "running"}>
        <Markdown text={content.text} lineBreaks wraps={within(open, id)} className="text-foreground" />
      </LogDetails>
    );
  }
  const { details } = lookOf(content.call.name);
  const wraps = within(open, id);
  const Shown = DETAILS[details];
  const fallback = <Shown content={content} wraps={wraps} />;
  const pluginView = details === "call" ? callViewOf(contributed, content.call.name) : undefined;
  return (
    <LogDetails look={details === "change" ? "tight" : "panel"}>
      {askedBy !== undefined && (
        <p className="pb-2 text-xs wrap-anywhere text-muted-foreground">Asked by {showHidden(askedBy.join(", "))}</p>
      )}
      {pluginView === undefined ? (
        fallback
      ) : (
        <PluginBoundary plugin={pluginView.plugin} instead={fallback}>
          <pluginView.View
            call={content.call}
            answer={answerOf(content)}
            isDone={content.result !== undefined}
            isError={content.result?.isError === true}
            isCleaned={content.result?.isCleaned === true}
            wraps={wraps}
            fallback={fallback}
          />
        </PluginBoundary>
      )}
      {content.result?.isCleaned === true && <p className="py-1 text-xs text-muted-foreground">Output cleaned up</p>}
      <SeenImages images={content.result?.images} />
      {leavesIn(answered).map((leave) => (
        <LeaveLine key={leave.id} of={leave} />
      ))}
    </LogDetails>
  );
}
