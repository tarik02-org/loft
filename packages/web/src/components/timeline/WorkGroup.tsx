import { useViewRef } from "@loft/plugin/client/view";
import { AnchoredScroll } from "@loft/ui/AnchoredScroll";
import { Fold } from "@loft/ui/Fold";
import { Anchor } from "@loft/ui/anchor";
import { RowTimestamp } from "@loft/ui/parts";
import { onResize } from "@loft/ui/onResize";
import { cn } from "@loft/ui/utils";
import { useContext, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { RowIcon } from "@loft/ui/RowIcon";
import { WorkDetails } from "#/components/timeline/WorkDetails.tsx";
import { LogButton, LogGroup } from "@loft/ui/LogRow";
import { WorkRow } from "#/components/timeline/WorkRow.tsx";
import { TimelineContext } from "#/components/timeline/context.ts";
import { STEP } from "#/components/view/glide.ts";
import { MARKED, useMark } from "#/components/view/viewHere.ts";
import type { RowOf, Work } from "@loft/client/timeline/row";

/** What several calls in a row came to: `Ran 3 commands and changed 2 files`. */
export function WorkToggle({ row }: { readonly row: RowOf<"work-toggle"> }) {
  const { toggle } = useContext(TimelineContext).open;
  return (
    <LogButton
      aria-label={row.failed ? `${row.summary}, tool call failed` : row.summary}
      aria-expanded={row.expanded}
      onClick={() => {
        toggle(row.groupId);
      }}
      icon={<RowIcon name={row.icon} />}
      label={<span className="block truncate">{row.summary}</span>}
      trailing={<RowTimestamp at={row.at} />}
    />
  );
}

/** One of a group, which goes by its own ID as it would by itself. */
function Step({
  id,
  className,
  children,
}: {
  readonly id: string;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const mark = useMark((ids) => ids.has(id));
  return (
    <div data-anchor={id} data-mark={mark} className={cn(STEP, MARKED, className)}>
      {children}
    </div>
  );
}

const endOf = (element: HTMLElement) => element.scrollHeight - element.clientHeight - element.scrollTop;
const fadesOf = (element: HTMLElement) => ({ top: element.scrollTop > 1, bottom: endOf(element) > 1 });

/** The calls of an opened group, scrolled in place when there are many. */
export function WorkGroup({ id, works }: { readonly id: string; readonly works: ReadonlyArray<Work> }) {
  const { open } = useContext(TimelineContext);
  const box = useRef<HTMLElement>(null);
  const [fades, setFades] = useState({ top: false, bottom: false });
  const kept = useViewRef(`scroll/${id}`, Anchor);
  // An opened call gets its room, instead of a scroller in a scroller. It stays when the call is folded again: what is
  // below would jump up by all of it.
  const [roomy, setRoomy] = useState(false);
  if (!roomy && works.some((work) => open.has(work.id) || work.answered?.some((one) => open.has(one.id)) === true)) {
    setRoomy(true);
  }
  useLayoutEffect(() => {
    const scroller = box.current?.firstElementChild?.firstElementChild;
    const content = scroller?.firstElementChild;
    return !(scroller instanceof HTMLElement) || !(content instanceof HTMLElement)
      ? undefined
      : onResize([scroller, content], () => {
          setFades(fadesOf(scroller));
        });
  }, []);
  if (works.every(({ content }) => content._tag === "Thought")) {
    return works.map((work) => (
      <Step key={work.id} id={work.id}>
        <WorkDetails work={work} />
      </Step>
    ));
  }
  return (
    <LogGroup>
      <section ref={box} aria-label="Tool calls">
        <Fold open={roomy} folded="calc(var(--scrolled, 0px) + min(18rem, 50dvh))">
          <AnchoredScroll
            kept={kept}
            follow="grown"
            className={cn("overflow-x-hidden rounded-md", !roomy && "max-h-[min(18rem,50dvh)] overflow-y-auto")}
            style={{
              maskImage: roomy
                ? undefined
                : `linear-gradient(to bottom, ${fades.top ? "transparent, black 1.5rem" : "black"}, ${fades.bottom ? "black calc(100% - 1.5rem), transparent" : "black"})`,
            }}
            onScroll={({ currentTarget }) => {
              setFades(fadesOf(currentTarget));
              // From there on it unfolds, so that what is below goes on from where it is.
              currentTarget.parentElement?.style.setProperty("--scrolled", `${currentTarget.scrollTop}px`);
            }}
          >
            {works.map((work) => (
              <Step key={work.id} id={work.id} className="min-h-7">
                <WorkRow work={work} />
              </Step>
            ))}
          </AnchoredScroll>
        </Fold>
      </section>
    </LogGroup>
  );
}
