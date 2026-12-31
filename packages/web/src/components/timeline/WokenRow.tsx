import { showHidden } from "@loft/domain/hiddenText";
import { CopyIcon, QuoteIcon, RadioTowerIcon } from "lucide-react";
import { useContext } from "react";

import { ContextMenu } from "@loft/ui/ContextMenu";
import { copyText, textFrom } from "@loft/ui/copying";
import { TimelineContext } from "#/components/timeline/context.ts";
import { useLongText, useThreadId, wholeText } from "@loft/client/thread/longParts";
import { dataOf, textsOf, titleOf } from "@loft/client/conversation/happenings";
import { Highlighted } from "@loft/ui/Highlighted";
import { RowTimestamp } from "@loft/ui/parts";
import type { RowOf } from "@loft/client/timeline/row";
import { LogRow, RowChevron, RowDetails } from "@loft/ui/LogRow";

/** Something from outside that the agent was told. All but its notes are strangers' words, so it is plain text. */
export function WokenRow({ row: { id, at, happening, item, index, expanded } }: { readonly row: RowOf<"woken"> }) {
  const {
    open: { toggle },
    cite,
  } = useContext(TimelineContext);
  const title = showHidden(titleOf(happening));
  const threadId = useThreadId();
  const { data: long, said: longSaid } = textsOf({ happening, item, index });
  const { text, isPartial } = useLongText(long, expanded);
  const beside = useLongText(longSaid, expanded);
  const said = showHidden(beside.text);
  const { line, lines } = "data" in happening ? dataOf(text) : { line: said, lines: undefined };
  const data = lines === undefined ? undefined : showHidden(lines);
  const wholeData = () => {
    const whole = wholeText(threadId, long);
    return typeof whole === "string"
      ? showHidden(dataOf(whole).lines)
      : whole.then((all) => showHidden(dataOf(all).lines));
  };
  return (
    <ContextMenu
      render={<div />}
      entries={() => [
        data !== undefined && {
          label: "Copy data",
          icon: CopyIcon,
          onSelect: () => {
            copyText(wholeData());
          },
        },
        data !== undefined && {
          label: "Cite",
          icon: QuoteIcon,
          onSelect: () => {
            const { position } = item;
            cite([
              {
                source: { place: { _tag: "Happening", position, index }, path: `/happenings/${index}/data` },
                text: textFrom(wholeData),
              },
            ]);
          },
        },
      ]}
    >
      <LogRow
        name={title}
        expanded={expanded}
        onPress={() => {
          toggle(id);
        }}
        icon={<RadioTowerIcon aria-hidden className="size-4 text-icon-muted" />}
        label={
          <span className="flex min-w-0 items-baseline gap-2">
            <span data-find="" className="max-w-3/4 shrink-0 truncate font-medium text-foreground">
              {title}
            </span>
            {!expanded && <span className="min-w-0 flex-1 truncate">{showHidden(line)}</span>}
          </span>
        }
        trailing={
          <>
            <RowTimestamp at={at} className="leading-6" />
            <RowChevron isOpen={expanded} />
          </>
        }
      >
        <RowDetails isOpen={expanded}>
          <div className="grid gap-2 pt-1 ps-6 text-xs" data-partial={isPartial ? "" : undefined}>
            {said !== "" && (
              <p data-find="" className="wrap-anywhere whitespace-pre-wrap select-text">
                {said}
              </p>
            )}
            {data !== undefined && (
              <pre
                data-find=""
                className="max-h-96 overflow-auto rounded-lg border border-border bg-code px-3 py-2 font-mono wrap-anywhere whitespace-pre-wrap select-text"
              >
                <Highlighted code={data} language={"data" in happening && happening.cut ? "text" : "json"} />
              </pre>
            )}
            {happening._tag === "Event" && happening.cut && (
              <p className="text-muted-foreground">
                {happening.file === null
                  ? "Only the start is shown. The rest was too large to save."
                  : `Only the start is shown. The full text is in Files, at ${happening.file}`}
              </p>
            )}
          </div>
        </RowDetails>
      </LogRow>
    </ContextMenu>
  );
}
