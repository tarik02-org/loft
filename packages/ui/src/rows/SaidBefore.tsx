import type { AttachmentId } from "@loft/domain/Attachment";
import { showHidden } from "@loft/domain/hiddenText";
import type { UserItem } from "@loft/domain/Thread";
import { calledOf, originalOf } from "@loft/domain/Who";
import type { ReactNode } from "react";

import { Timestamp } from "#/base/parts.tsx";
import { cn } from "#/base/utils.ts";

interface SaidBeforeProps {
  readonly before: NonNullable<UserItem["before"]>;
  /** Draws the files that came along with one. Without it all files are only named. */
  readonly drawn?: (files: ReadonlySet<AttachmentId>) => ReactNode;
  readonly className?: string;
}

/** What others wrote in a service, as an agent was given it to read. All of it is strangers' words, so it is plain text. */
export function SaidBefore({ before, drawn, className }: SaidBeforeProps) {
  // They never change, and somebody may have written the same twice.
  const lines = before.map(({ writer, text, forwarded, at, files = [] }, index) => ({
    key: `${index}`,
    name: showHidden(calledOf(writer)),
    from: forwarded === undefined ? "" : ` (forwarded from ${showHidden(originalOf(forwarded))})`,
    text: showHidden(text),
    at,
    here: new Set(drawn === undefined ? [] : files.flatMap(({ id = [] }) => id)),
    named: files.flatMap(({ name, id }) => (drawn === undefined || id === undefined ? [showHidden(name)] : [])),
  }));
  return (
    <ul className={cn("grid gap-1.5 border-border/60 py-1", className)}>
      {lines.map(({ key, name, from, text, at, here, named }) => (
        <li key={key} className="wrap-anywhere whitespace-pre-wrap">
          <span className="font-medium">{name}</span>
          {from}
          {at !== undefined && (
            <>
              {" "}
              <Timestamp at={at} />
            </>
          )}{" "}
          {text}
          {named.length > 0 && <div className="text-xs text-muted-foreground">{named.join(", ")}</div>}
          {here.size > 0 && <div className="pt-1">{drawn?.(here)}</div>}
        </li>
      ))}
    </ul>
  );
}
