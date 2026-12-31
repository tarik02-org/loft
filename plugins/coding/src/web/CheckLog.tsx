import { Button } from "@loft/ui/button";
import { DialogPresence, ViewDialog } from "@loft/ui/dialogs";
import { Fold } from "@loft/ui/Fold";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { CopyButton } from "@loft/ui/parts";
import { Tip } from "@loft/ui/Tip";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { cn } from "@loft/ui/utils";
import { CircleAlertIcon, InfoIcon, Maximize2Icon, TerminalIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import type { CSSProperties, ReactNode } from "react";

import type { Ink } from "./ansi.ts";
import { logLines } from "./logLines.ts";
import type { LogRow } from "./logLines.ts";

const clock = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

// Keep the hue, but reserve opposite ends of the lightness range for text and its background.
function styleOf({ fg, bg, bold, dim, italic, underline }: Ink): CSSProperties {
  const color = fg ?? "var(--foreground)";
  return {
    color:
      fg || dim
        ? `light-dark(oklch(from ${color} ${dim ? "0.46" : "min(l,0.44)"} c h), oklch(from ${color} ${dim ? "0.73" : "max(l,0.77)"} c h))`
        : undefined,
    backgroundColor: bg
      ? `light-dark(oklch(from ${bg} max(l,0.91) min(c,0.07) h), oklch(from ${bg} min(l,0.29) min(c,0.07) h))`
      : undefined,
    fontWeight: bold ? "bold" : undefined,
    fontStyle: italic ? "italic" : undefined,
    textDecoration: underline ? "underline" : undefined,
  };
}

const marks = {
  error: { icon: CircleAlertIcon, label: "Error", tone: "bg-destructive/10 text-destructive-foreground" },
  warning: { icon: TriangleAlertIcon, label: "Warning", tone: "bg-warning-surface text-warning-foreground" },
  notice: { icon: InfoIcon, label: "Notice", tone: "text-info-foreground" },
  command: { icon: TerminalIcon, label: "Command", tone: "text-muted-foreground" },
};

interface LineProps {
  readonly row: LogRow;
  readonly timed: boolean;
}

function Line({ row, timed }: LineProps) {
  const [open, setOpen] = useState(row.open ?? false);
  const mark = row.kind === "failure" || row.kind === "plain" ? undefined : marks[row.kind];
  const content = (
    <>
      {timed && (
        <span className="w-[9ch] shrink-0 text-muted-foreground tabular-nums select-none">
          {row.time && (
            <Tip says={row.time}>
              <time dateTime={row.time}>{clock.format(Date.parse(row.time))}</time>
            </Tip>
          )}
        </span>
      )}
      {row.children && <FoldChevron isOpen={open} className="mt-0.5 size-3.5 shrink-0" />}
      {mark && <mark.icon aria-label={mark.label} className="mt-0.5 size-3.5 shrink-0" />}
      <span className="min-w-0 whitespace-pre-wrap wrap-anywhere select-text">
        {row.runs.length === 0
          ? row.text
          : row.runs.map(({ at, text, style }) => (
              <span key={at} style={styleOf(style)}>
                {text}
              </span>
            ))}
      </span>
    </>
  );

  const line = "flex min-h-[1lh] gap-1.5 px-2";
  if (!row.children) {
    return <div className={cn(line, mark?.tone, row.kind === "failure" && "bg-destructive/10")}>{content}</div>;
  }

  return (
    <>
      <button
        type="button"
        className={cn(
          line,
          "w-full cursor-pointer items-start bg-foreground/5 py-1 text-left font-semibold hover:bg-foreground/10 focus-visible:outline-ring max-md:py-2",
        )}
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
      >
        {content}
      </button>
      <Fold open={open}>
        {row.children.map((child) => (
          <Line row={child} key={child.at} timed={timed} />
        ))}
      </Fold>
    </>
  );
}

interface OutputProps {
  readonly rows: ReadonlyArray<LogRow>;
  readonly raw: string;
  readonly expand?: ReactNode;
}

function hasTime(row: LogRow): boolean {
  return !!row.time || !!row.children?.some(hasTime);
}

function Output({ rows, raw, expand }: OutputProps) {
  const phone = useIsPhone();
  const [showTime, setShowTime] = useState<boolean>();
  const hasTimes = rows.some(hasTime);
  const timed = hasTimes && (showTime ?? (!phone && !expand));

  return (
    <div className="min-w-0 overflow-hidden rounded-lg border bg-code">
      <div className="flex items-center justify-end gap-1 border-b px-1 py-0.5">
        {hasTimes && (
          <Button
            size="xs"
            variant={timed ? "secondary" : "ghost-muted"}
            aria-pressed={timed}
            className="max-md:h-9"
            onClick={() => {
              setShowTime(!timed);
            }}
          >
            Time
          </Button>
        )}
        <CopyButton text={raw} label="Copy raw log" size="icon-xs" className="max-md:size-9" />
        {expand}
      </div>
      <div
        className={cn(
          "overflow-auto py-1 font-mono text-xs select-text",
          expand ? "max-h-[min(60dvh,28rem)]" : "max-h-[70dvh]",
        )}
      >
        {rows.map((row) => (
          <Line key={row.at} row={row} timed={timed} />
        ))}
      </div>
    </div>
  );
}

export function CheckLog({
  raw,
  failed,
  name,
}: {
  readonly raw: string;
  readonly failed: boolean;
  readonly name: string;
}) {
  const [large, setLarge] = useState(false);
  const rows = logLines(raw, failed);

  return (
    <>
      <Output
        rows={rows}
        raw={raw}
        expand={
          <Button
            size="icon-xs"
            variant="ghost-muted"
            className="max-md:size-9"
            title="Expand log"
            aria-label="Expand log"
            onClick={() => {
              setLarge(true);
            }}
          >
            <Maximize2Icon />
          </Button>
        }
      />
      <DialogPresence>
        {large ? (
          <ViewDialog
            title={`${name} log`}
            width="sm:max-w-5xl"
            className="grid-cols-1"
            onClose={() => {
              setLarge(false);
            }}
          >
            <Output rows={rows} raw={raw} />
          </ViewDialog>
        ) : undefined}
      </DialogPresence>
    </>
  );
}
