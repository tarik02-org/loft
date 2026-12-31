import { sizeText } from "@loft/client/equipment/machines";
import { isThere, makesSense, MANY_NAMES, takenBy } from "@loft/client/equipment/manySandboxes";
import type { Chosen, ManyTo } from "@loft/client/equipment/manySandboxes";
import type { Sandbox } from "@loft/client/equipment/sandboxes";
import { useStopMany } from "@loft/client/queries/machines";
import { Button } from "@loft/ui/button";
import { MenuButton } from "@loft/ui/ContextMenu";
import {
  ArchiveIcon,
  EllipsisIcon,
  LayoutTemplateIcon,
  MoonIcon,
  PinIcon,
  PinOffIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";

const OTHERS = [
  { to: "cold", icon: MoonIcon },
  { to: "renewed", icon: LayoutTemplateIcon },
  { to: "kept", icon: PinIcon },
  { to: "released", icon: PinOffIcon },
  { to: "deleted", icon: Trash2Icon },
] as const satisfies ReadonlyArray<{ readonly to: ManyTo; readonly icon: unknown }>;

interface ManyBarProps {
  /** All that the filter shows. */
  readonly shown: ReadonlyArray<Sandbox>;
  readonly chosen: ReadonlyArray<Sandbox>;
  readonly onAll: () => void;
  readonly onNone: () => void;
  readonly onDo: (to: ManyTo, sandboxes: ReadonlyArray<Chosen>) => void;
}

const LINE = "flex flex-wrap items-center gap-x-3 gap-y-1.5 px-2 py-1.5 ps-3";

/** Over the end of the list: what can be done to those that are chosen, and what of that still waits for its turn. */
export function ManyBar({ shown, chosen, onAll, onNone, onDo }: ManyBarProps) {
  const queued = shown.filter(({ machine }) => machine?.queued !== undefined);
  if (chosen.length === 0 && queued.length === 0) {
    return null;
  }
  return (
    <div className="sticky bottom-4 z-10 mt-auto pt-4 max-md:bottom-[max(var(--safe-bottom,0px),--spacing(3))]">
      <div className="glass divide-y rounded-xl border border-edge bg-popover/(--glass-opacity) text-sm shadow-lg">
        {queued.length > 0 && <Waiting queued={queued} />}
        {chosen.length > 0 && <Doings chosen={chosen} count={shown.length} onAll={onAll} onNone={onNone} onDo={onDo} />}
      </div>
    </div>
  );
}

function Waiting({ queued }: { readonly queued: ReadonlyArray<Sandbox> }) {
  const stop = useStopMany();
  const waiting = queued.filter(({ machine }) => machine?.queued?.refused === null);
  const refused = queued.filter((one) => !waiting.includes(one));
  const forget = (those: ReadonlyArray<Sandbox>, failed: string) => {
    stop.mutate(
      those.map(({ environment }) => environment.id),
      { failed },
    );
  };
  return (
    <div role="status" className={LINE}>
      {waiting.length > 0 && (
        <span className="flex items-center gap-2 tabular-nums">
          {waiting.length} waiting
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              forget(waiting, "Couldn't stop the rest");
            }}
          >
            Stop
          </Button>
        </span>
      )}
      {refused.length > 0 && (
        <span className="flex items-center gap-2 tabular-nums">
          {refused.length} not changed
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              forget(refused, "Couldn't dismiss that");
            }}
          >
            Dismiss
          </Button>
        </span>
      )}
    </div>
  );
}

interface DoingsProps extends Omit<ManyBarProps, "shown"> {
  readonly count: number;
}

function Doings({ chosen, count, onAll, onNone, onDo }: DoingsProps) {
  const there = chosen.filter(isThere);
  const those = (to: ManyTo) => there.filter((one) => makesSense(to, one));
  const ofAll = (some: number) => (some === chosen.length ? "" : `${some} of ${chosen.length}`);
  const { bytes, isAll } = takenBy(chosen);
  const archived = those("archived");
  return (
    <div role="toolbar" aria-label="Actions for selected sandboxes" className={LINE}>
      <span className="tabular-nums">
        {chosen.length} selected
        {bytes > 0 && (
          <span className="text-muted-foreground">
            {" · "}
            {isAll ? "" : "at least "}
            {sizeText(bytes)}
          </span>
        )}
      </span>
      {chosen.length < count && (
        <Button size="xs" variant="ghost-muted" onClick={onAll}>
          Select all {count}
        </Button>
      )}
      <span className="ms-auto flex items-center gap-1.5">
        {archived.length > 0 && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              onDo("archived", archived);
            }}
          >
            <ArchiveIcon />
            {`${MANY_NAMES.archived} ${ofAll(archived.length)}`.trim()}
          </Button>
        )}
        <MenuButton
          side="top"
          entries={OTHERS.map(({ to, icon }) => {
            const fit = those(to);
            return (
              fit.length > 0 && {
                label: `${MANY_NAMES[to]}…`,
                icon,
                destructive: to === "deleted",
                detail: ofAll(fit.length),
                onSelect: () => {
                  onDo(to, fit);
                },
              }
            );
          })}
          render={<Button size="icon-sm" variant="ghost-muted" aria-label="More for selected sandboxes" />}
        >
          <EllipsisIcon />
        </MenuButton>
        <Button size="icon-sm" variant="ghost-muted" aria-label="Clear selection" onClick={onNone}>
          <XIcon />
        </Button>
      </span>
    </div>
  );
}
