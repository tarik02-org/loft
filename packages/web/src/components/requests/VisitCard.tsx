import { showHidden } from "@loft/domain/hiddenText";
import { Button } from "@loft/ui/button";
import { ExternalLinkIcon } from "lucide-react";

import { RequestFrame } from "#/components/requests/RequestFrame.tsx";
import { useRequest } from "#/components/requests/useRequest.ts";
import type { CardProps } from "#/components/requests/useRequest.ts";
import { Words } from "#/components/requests/Words.tsx";
import { pageOf } from "@loft/client/requests/requests";
import type { AskOf } from "@loft/client/requests/requests";

/** Something to do on a page. */
export function VisitCard({ ask, ...card }: CardProps & { readonly ask: AskOf<"Visit"> }) {
  const state = useRequest(card.request);
  const { opened } = state.draft;
  const page = pageOf(ask.url);
  return (
    <RequestFrame
      {...card}
      state={state}
      title={`${ask.from} asks you to open a page`}
      offers={page === undefined ? [] : [{ label: "Done", variant: opened ? "default" : "outline" }]}
      onSend={() => {
        state.send({ _tag: "Visited" });
      }}
      beside={
        page !== undefined && (
          <Button
            size="sm"
            variant={opened ? "outline" : "default"}
            // The page is not told where it was opened from, and cannot reach back.
            render={<a href={page.href} target="_blank" rel="noopener noreferrer" aria-label={`Open ${page.host}`} />}
            onClick={() => {
              state.change({ opened: true });
            }}
          >
            <ExternalLinkIcon />
            Open page
          </Button>
        )
      }
    >
      <Words of={card.request}>{ask.message}</Words>
      <div className="grid gap-1">
        <p className="text-xs text-muted-foreground">
          {page === undefined
            ? "This isn't the address of a web page, so it can't be opened"
            : `The page is on ${page.host}`}
        </p>
        <p dir="ltr" className="rounded-lg bg-muted/60 px-3 py-2 font-mono text-xs break-all select-text">
          {showHidden(page?.href ?? ask.url)}
        </p>
      </div>
    </RequestFrame>
  );
}
