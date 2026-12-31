import { isThisComputer } from "@loft/domain/ownTls";
import { CircleAlertIcon, CircleCheckIcon, InfoIcon, TriangleAlertIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useEffect } from "react";
import type { ReactNode } from "react";

import { showProblem } from "#/base/toasts.tsx";
import { cn } from "#/base/utils.ts";

// How something does, and what there is to know of it.

export type Tone = "good" | "quiet" | "warning" | "bad";

const DOTS: Readonly<Record<Tone, string>> = {
  good: "bg-success",
  quiet: "bg-muted-foreground/40",
  warning: "bg-warning",
  bad: "bg-destructive",
};

/** How something does now, in a word or two. */
export const State = ({ tone, children }: { readonly tone: Tone; readonly children: ReactNode }) => (
  <span className="inline-flex items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground max-md:text-sm">
    <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", DOTS[tone])} />
    {children}
  </span>
);

const NOTES: Readonly<Record<Tone, readonly [LucideIcon, string]>> = {
  good: [CircleCheckIcon, "text-success"],
  quiet: [InfoIcon, "text-muted-foreground"],
  warning: [TriangleAlertIcon, "text-warning"],
  bad: [CircleAlertIcon, "text-destructive"],
};

interface NoteProps {
  readonly tone: Tone;
  /** For one that stands by itself, and not in a row or a section. */
  readonly isFramed?: boolean;
  /** Read out when it comes: an answer to what a person did. */
  readonly role?: "alert" | "status";
  readonly children: ReactNode;
}

/** Something to know, with a sign of how much it matters. */
export function Note({ tone, isFramed = false, role, children }: NoteProps) {
  const [Icon, color] = NOTES[tone];
  return (
    <div
      role={role}
      className={cn(
        "flex gap-2 text-xs leading-normal text-foreground select-text",
        isFramed && "rounded-xl border border-border/60 bg-card px-3 py-3 text-sm sm:px-4",
      )}
    >
      <Icon aria-hidden className={cn("mt-px size-3.5 shrink-0", isFramed && "mt-0.5 size-4", color)} />
      <div className="min-w-0 flex-1 wrap-anywhere">{children}</div>
    </div>
  );
}

/** What a command that gets a program risks at the address of this page. At one with TLS, or of this computer, nothing. */
export const OpenWay = ({ at: { protocol, hostname } }: { readonly at: Pick<Location, "protocol" | "hostname"> }) =>
  protocol === "https:" || isThisComputer(hostname) ? null : (
    <Note tone="warning">Without HTTPS, anyone on the network path could replace the program.</Note>
  );

interface FailedProps {
  readonly error: { readonly message: string } | null | undefined;
}

/** Why something could not be done, right where that was; nothing while all is well. */
export const Failed = ({ error }: FailedProps) =>
  error === null || error === undefined ? null : (
    <Note tone="bad" role="alert">
      {error.message}
    </Note>
  );

/** The same of what was done on a page or in a list, for as long as it is so. It lies over that, which stays as it is. */
export function Problem({ error }: FailedProps) {
  const says = error?.message;
  useEffect(() => (says === undefined ? undefined : showProblem(says)), [says]);
  return null;
}

/** The same in the place of what cannot be shown for it. */
export const Unread = ({ error }: FailedProps) =>
  error === null || error === undefined ? null : (
    <Note isFramed tone="bad" role="alert">
      {error.message}
    </Note>
  );

/** In place of rows, where there are none. */
export const Empty = ({ children }: { readonly children: ReactNode }) => (
  <p className="px-4 py-8 text-center text-sm text-pretty text-muted-foreground max-md:px-3 max-md:py-2 max-md:text-start max-md:text-base">
    {children}
  </p>
);
