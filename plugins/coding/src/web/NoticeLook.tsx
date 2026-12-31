import { showHidden } from "@loft/domain/hiddenText";
import type { TabAddress } from "@loft/plugin/client/Tab";
import type { ItemLook } from "@loft/plugin/web/Item";
import { CircleXIcon } from "lucide-react";
import type { ReactNode } from "react";

import { summaryOf } from "../Notice.ts";
import type { Notice } from "../Notice.ts";
import type { ItemRef } from "../contract/Forge.ts";
import { StateIcon, lookOf } from "./presentation.tsx";

interface NoticeLookProps {
  readonly data: Notice;
  readonly open: (ref: ItemRef) => TabAddress;
  readonly children: (look: ItemLook) => ReactNode;
}

/** What happened to a pull request or an issue, as it was then. */
export function NoticeLook({ data, open, children }: NoticeLookProps) {
  const { ref, name, status, note, news } = data;
  const { failed = [], comments = [] } = news;
  const hasMore = note !== null || failed.length > 0 || comments.length > 0;
  return children({
    icon: <StateIcon look={lookOf(ref, news.state, status)} />,
    title: `${name} ${showHidden(news.title)}`,
    summary: showHidden(summaryOf(news)),
    tab: open(ref),
    ...(hasMore ? { details: <Details note={note} failed={failed} comments={comments} /> } : {}),
  });
}

interface DetailsProps {
  readonly note: string | null;
  readonly failed: NonNullable<Notice["news"]["failed"]>;
  readonly comments: NonNullable<Notice["news"]["comments"]>;
}

const placeOf = ({ file, line }: DetailsProps["comments"][number]) =>
  file === undefined ? "" : ` on ${showHidden(file)}${line === undefined || line === null ? "" : `:${line}`}`;

const Details = ({ note, failed, comments }: DetailsProps) => (
  <div className="grid gap-2 text-xs">
    {note !== null && (
      <p data-find="" className="wrap-anywhere whitespace-pre-wrap text-muted-foreground select-text">
        {note}
      </p>
    )}
    {failed.length > 0 && (
      <ul className="grid gap-1">
        {failed.map(({ check, name }) => (
          <li key={check} className="flex min-w-0 items-center gap-1.5">
            <CircleXIcon aria-label="Failed" className="size-3.5 shrink-0 text-destructive" />
            <span data-find="" className="min-w-0 truncate select-text">
              {showHidden(name)}
            </span>
          </li>
        ))}
      </ul>
    )}
    {comments.map((comment) => (
      <figure
        key={`${comment.by} ${placeOf(comment)} ${comment.text}`}
        className="rounded-lg border border-border/60 px-3 py-2"
      >
        <figcaption className="mb-1 truncate text-muted-foreground">
          <span data-find="" className="font-medium text-foreground">
            {showHidden(comment.by)}
          </span>
          {placeOf(comment)}
        </figcaption>
        <p data-find="" className="wrap-anywhere whitespace-pre-wrap select-text">
          {showHidden(comment.text)}
        </p>
      </figure>
    ))}
  </div>
);
