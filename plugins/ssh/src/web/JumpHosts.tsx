import { Button } from "@loft/ui/button";
import { SortableList, useKeptFocus, useSorted } from "@loft/ui/dragging";
import { FieldGroup } from "@loft/ui/fields";
import { Select } from "@loft/ui/select";
import { cn } from "@loft/ui/utils";
import { GripVerticalIcon, XIcon } from "lucide-react";

import { hopsTo, HostId } from "../Host.ts";
import type { Host } from "../Host.ts";
import { placeOf } from "../client/hostRows.ts";

interface JumpHostsProps {
  /** Those that there are, without the one that it is about. */
  readonly hosts: ReadonlyArray<Host>;
  /** What that is called. */
  readonly name: string;
  readonly jumpIds: ReadonlyArray<HostId>;
  readonly onChange: (jumpIds: ReadonlyArray<HostId>) => void;
  /** Why one cannot be on the way. */
  readonly whyNot: (host: Host) => string | undefined;
}

/** The way to a host, in its order: Loft reaches the first one itself. */
export function JumpHosts({ hosts, name, jumpIds, onChange, whyNot }: JumpHostsProps) {
  const hops = hopsTo(hosts, { jumpIds });
  const move = (id: string, to: (from: number) => number) => {
    const from = jumpIds.findIndex((one) => one === id);
    const [moved] = jumpIds.slice(from, from + 1);
    if (moved !== undefined) {
      onChange(jumpIds.toSpliced(from, 1).toSpliced(to(from), 0, moved));
    }
  };
  const others = hosts.filter(({ id }) => !jumpIds.includes(id));
  return (
    <FieldGroup
      label="Jump hosts"
      hint={hops.length === 0 ? undefined : [...hops.map((hop) => hop.name), name.trim() || "This host"].join(" → ")}
    >
      {hops.length > 0 && (
        <SortableList
          items={hops}
          idOf={({ id }) => id}
          onMove={(id, target) => {
            move(id, () => jumpIds.findIndex((one) => one === target.id));
          }}
        >
          {(shown) => (
            <ol aria-label="Jump hosts" className="grid divide-y divide-border/50 rounded-lg border">
              {shown.map((hop) => (
                <Hop
                  key={hop.id}
                  hop={hop}
                  isAlone={hops.length === 1}
                  whyNot={whyNot(hop)}
                  onStep={(by) => {
                    move(hop.id, (from) => Math.max(0, from + by));
                  }}
                  onRemove={() => {
                    onChange(jumpIds.filter((one) => one !== hop.id));
                  }}
                />
              ))}
            </ol>
          )}
        </SortableList>
      )}
      <Select<string>
        aria-label="Add a jump host"
        value=""
        disabled={others.length === 0}
        options={[
          ["", hops.length === 0 ? "None" : "Add another"],
          ...others.map((one) => [one.id, one.name, undefined, whyNot(one)] as const),
        ]}
        onChange={(id) => {
          if (id !== "") {
            onChange([...jumpIds, HostId.make(id)]);
          }
        }}
      />
    </FieldGroup>
  );
}

interface HopProps {
  readonly hop: Host;
  readonly isAlone: boolean;
  readonly whyNot: string | undefined;
  readonly onStep: (by: 1 | -1) => void;
  readonly onRemove: () => void;
}

function Hop({ hop, isAlone, whyNot, onStep, onRemove }: HopProps) {
  const { setItem, style, setHandle, listeners } = useSorted(hop.id);
  const { setKept, keepFocus } = useKeptFocus();
  return (
    <li
      ref={setItem}
      className="flex min-h-9 items-center gap-2 pe-1.5 text-base max-sm:min-h-11 sm:text-sm"
      style={style}
    >
      <button
        ref={(element) => {
          setKept(element);
          setHandle(element);
        }}
        type="button"
        aria-label={`Move ${hop.name}`}
        aria-keyshortcuts="ArrowUp ArrowDown"
        // It keeps its room, or the name would move as a second one comes.
        className={cn(
          "grid w-7 shrink-0 cursor-grab touch-none place-items-center self-stretch rounded-sm text-muted-foreground/70 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:w-10",
          isAlone && "invisible",
        )}
        onKeyDown={(event) => {
          const by = { ArrowUp: -1 as const, ArrowDown: 1 as const }[event.key];
          if (by !== undefined) {
            event.preventDefault();
            keepFocus();
            onStep(by);
          }
        }}
        {...listeners}
      >
        <GripVerticalIcon aria-hidden className="size-3.5" />
      </button>
      <span className="shrink-0">{hop.name}</span>
      <span
        className={cn(
          "min-w-0 flex-1 truncate text-end text-xs text-muted-foreground",
          whyNot !== undefined && "text-warning-foreground",
        )}
      >
        {whyNot ?? placeOf(hop)}
      </span>
      <Button
        size="icon-xs"
        variant="ghost-muted"
        className="pointer-coarse:size-9"
        aria-label={`Remove ${hop.name} from the way`}
        title="Remove"
        onClick={onRemove}
      >
        <XIcon />
      </Button>
    </li>
  );
}
