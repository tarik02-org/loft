import { RECORD } from "@loft/domain/Handover";
import { vendorOf } from "@loft/domain/Model";
import type * as Thread from "@loft/domain/Thread";
import { ArrowRightIcon, CircleAlertIcon, CircleStopIcon, InfoIcon, Minimize2Icon } from "lucide-react";
import { useContext } from "react";

import { within } from "@loft/ui/kept";
import { Button } from "@loft/ui/button";
import { Markdown } from "@loft/ui/Markdown";
import { RowTimestamp } from "@loft/ui/parts";
import { SaidBefore } from "@loft/ui/SaidBefore";
import { Looked } from "#/components/handover/Looked.tsx";
import { MakerMark } from "@loft/ui/MakerMark";
import { TimelineContext } from "#/components/timeline/context.ts";
import { Files } from "#/components/timeline/Files.tsx";
import { LogRow, RowChevron, RowDetails } from "@loft/ui/LogRow";
import { reasonIn } from "@loft/client/timeline/failure";
import { useBefore, useLongText } from "@loft/client/thread/longParts";
import { cameTo } from "@loft/client/timeline/handoverWords";
import type { RowOf } from "@loft/client/timeline/row";
import { moreIn } from "@loft/client/timeline/rowWords";

export const Interrupted = () => (
  <LogRow
    wrapLabel
    icon={
      <span className="flex size-4 items-center justify-center text-icon-muted">
        <CircleStopIcon aria-hidden className="block size-4 shrink-0 stroke-2" />
      </span>
    }
    label="Run interrupted"
  />
);

function Summary({ id, item, text }: { readonly id: string; readonly item: Thread.ItemHead; readonly text: string }) {
  const { open } = useContext(TimelineContext);
  const path = item.content._tag === "Compaction" ? "/summary" : "/text";
  const whole = useLongText({ item, path, text, pick: moreIn }, true);
  return (
    <div className="max-h-96 overflow-auto ps-6 pe-2 pt-1 text-sm" data-partial={whole.isPartial ? "" : undefined}>
      <Markdown text={whole.text} wraps={within(open, id)} />
    </div>
  );
}
/** What was said in a channel, for which the agent was woken. The text beside it is for the agent alone. */
function Heard({ item }: { readonly item: Thread.ItemHead }) {
  const { before, isPartial } = useBefore({ item }, true);
  const attachments = item.content._tag === "User" ? (item.content.attachments ?? []) : [];
  return (
    <div className="max-h-96 overflow-auto ps-6 pe-2 pt-1 text-sm" data-partial={isPartial ? "" : undefined}>
      <SaidBefore
        before={before}
        drawn={(files) => <Files files={attachments.filter((file) => files.has(file.id))} />}
        className="border-s-2 ps-3"
      />
    </div>
  );
}
function HandedOver({
  item,
  choice,
  label,
}: Pick<RowOf<"note">, "choice" | "label"> & { readonly item: Thread.HandoverItem }) {
  const { engine, because, way, details } = item;
  if (way === RECORD && choice !== undefined) {
    return label;
  }
  return (
    <Looked way={way} plain={label}>
      {({ Note: Look }) =>
        Look && (
          <>
            <Look engine={engine} because={because} details={details} />
            {choice !== undefined && ` · ${choice}`}
            {cameTo(item).map((said) => ` · ${said}`)}
          </>
        )
      }
    </Looked>
  );
}

/** Something that happened to the conversation, with more to read if there is any. */
export function Note({ row: { id, at, label, text, item, choice, expanded } }: { readonly row: RowOf<"note"> }) {
  const { open, changes } = useContext(TimelineContext);
  if (text === undefined) {
    const goesOn = <ArrowRightIcon aria-hidden className="size-4 text-icon-muted" />;
    const { content } = item;
    return (
      <LogRow
        wrapLabel
        icon={content._tag === "Choice" ? <MakerMark vendor={vendorOf({ id: content.model })} /> : goesOn}
        label={content._tag === "Handover" ? <HandedOver item={content} choice={choice} label={label} /> : label}
        trailing={<RowTimestamp at={at} />}
      />
    );
  }
  // A summary, what a plugin told the agent, or why something else goes on.
  const isReason = item.content._tag === "Assistant" || item.content._tag === "Failure";
  const isHeard = item.content._tag === "User" && (item.content.before ?? []).length > 0;
  const Icon = isReason ? ArrowRightIcon : item.content._tag === "User" ? InfoIcon : Minimize2Icon;
  const icon = <Icon aria-hidden className="size-4 text-icon-muted" />;
  const whole = changes?.whole?.position === item.position ? changes.whole : undefined;
  return (
    <>
      <LogRow
        expanded={expanded}
        onPress={() => {
          open.toggle(id);
        }}
        icon={icon}
        label={label}
        beside={
          whole && (
            <Button
              size="xs"
              variant="ghost-muted"
              onClick={(event) => {
                event.stopPropagation();
                whole.goOn();
              }}
            >
              Continue from the full thread
            </Button>
          )
        }
        trailing={
          <>
            <RowTimestamp at={at} />
            <RowChevron isOpen={expanded} />
          </>
        }
      />
      <RowDetails isOpen={expanded}>
        {isReason ? (
          <Reason item={item} text={text} />
        ) : isHeard ? (
          <Heard item={item} />
        ) : (
          <Summary id={id} item={item} text={text} />
        )}
      </RowDetails>
    </>
  );
}

/** In the words of whoever failed. */
function Reason({ item, text }: { readonly item: Thread.ItemHead; readonly text: string }) {
  const path = item.content._tag === "Assistant" ? "/error" : "/text";
  const whole = useLongText({ item, path, text, pick: reasonIn }, true);
  return (
    <p
      data-find=""
      data-partial={whole.isPartial ? "" : undefined}
      className="ms-7.5 py-1 text-sm leading-relaxed wrap-break-word whitespace-pre-wrap text-foreground/80"
    >
      {whole.text}
    </p>
  );
}

export function RunError({ row: { at, title, text, item } }: { readonly row: RowOf<"error"> }) {
  return (
    <LogRow
      wrapLabel
      icon={<CircleAlertIcon className="size-4 text-destructive" />}
      label={<span className="text-sm font-medium text-destructive-foreground select-text!">{title}</span>}
      trailing={<RowTimestamp at={at} />}
    >
      <Reason item={item} text={text} />
    </LogRow>
  );
}
