import { BotIcon, CheckIcon, CopyIcon, ImagesIcon, XIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import type { ComponentProps, ReactNode } from "react";

import { Button } from "#/base/button.tsx";
import { copyText } from "#/base/copying.ts";
import { Tip } from "#/base/Tip.tsx";
import { copyPicture } from "#/page/pictures.ts";
import { useNowSecond, useToday } from "#/page/useNow.ts";
import { cn } from "#/base/utils.ts";

const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const day = new Intl.DateTimeFormat(undefined, { month: "numeric", day: "numeric" });
const full = new Intl.DateTimeFormat(undefined, { dateStyle: "long", timeStyle: "short" });

const DAY_MILLISECONDS = 86_400_000;
const startOfDay = (at: number) => new Date(at).setHours(0, 0, 0, 0);

function dayAware(at: number, today: number): string {
  const days = Math.round((today - startOfDay(at)) / DAY_MILLISECONDS);
  return days <= 0
    ? time.format(at)
    : days === 1
      ? `yesterday at ${time.format(at)}`
      : `${day.format(at)} ${time.format(at)}`;
}

/** The full date and time. */
export const exactly = (at: number): string => full.format(at);

/** When something was sent, with its full date on hover. */
export function Timestamp({ at, className }: { readonly at: number; readonly className?: string }) {
  const today = useToday();
  return (
    <Tip says={full.format(at)}>
      <span className={cn("text-xs whitespace-nowrap text-muted-foreground tabular-nums", className)}>
        {dayAware(at, today)}
      </span>
    </Tip>
  );
}

/** A row's time, which takes no room until the row is pointed at. */
export const RowTimestamp = ({ at, className }: { readonly at: number; readonly className?: string }) => (
  <Timestamp
    at={at}
    className={cn(
      "pointer-events-none absolute me-1 shrink-0 rounded-md opacity-0 group-focus-within/timeline-row:pointer-events-auto group-focus-within/timeline-row:static group-focus-within/timeline-row:opacity-100 group-hover/timeline-row:pointer-events-auto group-hover/timeline-row:static group-hover/timeline-row:opacity-100",
      className,
    )}
  />
);

const COPIED_MILLISECONDS = 1200;
/** So that it can be read. */
const NOT_COPIED_MILLISECONDS = 4000;

interface CopyingProps {
  /** Copies it, and tells then whether it did. */
  readonly copy: (onEnded: (isCopied: boolean) => void) => void;
  readonly icon?: LucideIcon;
  readonly label: string;
  /** What stands on it, beside the sign; only that without them. */
  readonly words?: string;
  readonly size?: ComponentProps<typeof Button>["size"];
  readonly variant?: ComponentProps<typeof Button>["variant"];
  readonly className?: string;
  readonly disabled?: boolean;
}

/** Copies something, and says whether it did: for each button that does. */
function CopyingButton({
  copy,
  icon = CopyIcon,
  label,
  words,
  size = "xs",
  variant = "ghost-muted",
  className,
  disabled = false,
}: CopyingProps) {
  /** Of the last time that it was pressed, for a moment. */
  const [outcome, setOutcome] = useState<{ readonly isCopied: boolean }>();
  useEffect(() => {
    const timer =
      outcome === undefined
        ? undefined
        : window.setTimeout(
            () => {
              setOutcome(undefined);
            },
            outcome.isCopied ? COPIED_MILLISECONDS : NOT_COPIED_MILLISECONDS,
          );
    return () => {
      window.clearTimeout(timer);
    };
  }, [outcome]);
  const said = outcome === undefined ? undefined : outcome.isCopied ? "Copied" : "Couldn't copy";
  const Icon = outcome === undefined ? icon : outcome.isCopied ? CheckIcon : XIcon;
  return (
    <Button
      size={size}
      variant={variant}
      className={className}
      disabled={disabled}
      aria-label={words === undefined ? (said ?? label) : undefined}
      title={words === undefined ? label : undefined}
      onClick={() => {
        copy((isCopied) => {
          setOutcome({ isCopied });
        });
      }}
    >
      <Icon
        className={cn(words === undefined && "size-3", words === undefined && said === "Copied" && "text-primary")}
      />
      {words !== undefined && (said ?? words)}
    </Button>
  );
}

interface CopyButtonProps extends Omit<CopyingProps, "copy" | "icon"> {
  readonly text: string | (() => string | Promise<string>);
}

export const CopyButton = ({ text, ...button }: CopyButtonProps) => (
  <CopyingButton
    {...button}
    copy={(onEnded) => {
      copyText(typeof text === "string" ? text : text(), onEnded);
    }}
  />
);

/** In the bar of a file that is a picture. */
export const CopyImageButton = ({ url }: { readonly url: string }) => (
  <CopyingButton
    icon={ImagesIcon}
    label="Copy image"
    size="icon-xs"
    copy={(onEnded) => {
      copyPicture(url, onEnded);
    }}
  />
);

/** Light that runs over a label while something goes on: a window that moves, and in it the label, which stays. */
export const Shimmer = ({ children, className }: { readonly children: ReactNode; readonly className?: string }) => (
  <span aria-hidden data-now="" className="pointer-events-none absolute inset-0 text-foreground select-none shimmer">
    <span className={cn("block size-full", className)}>{children}</span>
  </span>
);

/** Seconds since, as they pass. */
export function ElapsedTime({
  since,
  format,
}: {
  readonly since: number;
  readonly format: (milliseconds: number) => string;
}) {
  const now = useNowSecond();
  return <span className="tabular-nums">{format(Math.max(0, now - since))}</span>;
}

/** Something said in the middle, as nothing else is there. */
export const Said = ({ error = false, children }: { readonly error?: boolean; readonly children: ReactNode }) => (
  <div
    className={cn(
      "flex flex-1 items-center justify-center p-5 text-center text-xs wrap-anywhere",
      error ? "text-error-foreground" : "text-faint-foreground",
    )}
  >
    {children}
  </div>
);

/** Beside the name of an account that is a program's. */
export const BotMark = () => (
  <span className="shrink-0 rounded-sm bg-muted px-1 text-xs font-normal text-muted-foreground">Bot</span>
);

/** A line for a terminal, with a button that copies it. */
export const Command = ({ text, label }: { readonly text: string; readonly label: string }) => (
  <div className="flex items-start gap-1 rounded-lg border bg-code py-1.5 ps-3 pe-1.5">
    <code className="min-w-0 flex-1 py-1 font-mono text-xs break-all select-all">{text}</code>
    <CopyButton text={text} label={label} size="icon-xs" />
  </div>
);

const initialsOf = (name: string): string =>
  name
    .split(/[\s._-]+/)
    .flatMap((word) => word.match(/^./u) ?? [])
    .slice(0, 2)
    .join("")
    .toUpperCase();
/** One of the colors for each name, and always the same. */
const hueOf = (name: string): number => {
  let sum = 0;
  for (const sign of name) {
    sum += sign.codePointAt(0) ?? 0;
  }
  return (sum * 37) % 360;
};

interface PersonMarkProps {
  readonly name: string;
  readonly isBot: boolean;
  readonly className?: string;
}

/** Stands for somebody, as large as an icon unless it is said otherwise. */
export const PersonMark = ({ name, isBot, className }: PersonMarkProps) =>
  isBot ? (
    <BotIcon aria-hidden className={cn("size-5 shrink-0 text-muted-foreground", className)} />
  ) : (
    <span
      aria-hidden
      className={cn(
        "inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[.5rem] leading-none font-semibold select-none",
        className,
        // Whatever it stands in, it has a color of its own behind it.
        "text-white",
      )}
      style={{ backgroundColor: `oklch(50% 0.1 ${hueOf(name)})` }}
    >
      {initialsOf(name)}
    </span>
  );
