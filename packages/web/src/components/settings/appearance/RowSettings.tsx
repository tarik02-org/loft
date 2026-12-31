import { Choice } from "@loft/ui/Choice";
import { Button } from "@loft/ui/button";
import { DragBetween, useDraggedBetween, useDropPlace } from "@loft/ui/dragging";
import { Popover, PopoverPopup, PopoverTrigger } from "@loft/ui/popover";
import { Switch } from "@loft/ui/switch";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { cn } from "@loft/ui/utils";
import { ArrowLeftIcon, ArrowRightIcon, ChevronDownIcon, GripVerticalIcon, PlusIcon, Undo2Icon } from "lucide-react";
import { useId, useState } from "react";

import { RowPreview } from "#/components/rows/RowPreview.tsx";
import {
  DEFAULTS,
  LANES,
  PRESETS,
  addSpacer,
  changeForm,
  itemId,
  move,
  removeSpacer,
  useRowLayout,
} from "#/components/rows/layout.ts";
import type { Lane, Layout, Surface, Token } from "#/components/rows/layout.ts";

const SURFACES = [
  { id: "desktop", name: "Desktop sidebar" },
  { id: "mobile", name: "Mobile home" },
] as const;

const LOOKS = [
  ["compact", "Compact"],
  ["balanced", "Balanced"],
  ["rich", "Rich card"],
] as const;

const LINES = { top: "Top", middle: "Middle", bottom: "Bottom", hidden: "Hidden" };

const LABELS = {
  title: "Title",
  status: "Status",
  time: "Time",
  outcome: "Outcome",
  pullRequest: "Pull request",
  environment: "Environment",
  threads: "Threads",
  subagents: "Subagents",
  model: "Model",
  zone: "Zone",
  spacer: "Spacer",
};

const FORMS = {
  title: [
    { id: "title:truncate", name: "Truncate" },
    { id: "title:wrap", name: "Wrap" },
  ],
  environment: [
    { id: "environment:wide", name: "Wide" },
    { id: "environment:compact", name: "Compact" },
  ],
} as const;

const matches = (one: Layout, other: Layout) =>
  one.keep === other.keep && LANES.every((lane) => one[lane].join() === other[lane].join());

export function RowSettings() {
  const isPhone = useIsPhone();
  const [surface, setSurface] = useState<Surface>(isPhone ? "mobile" : "desktop");
  const [layout, change] = useRowLayout(surface);
  const keepId = useId();

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3 p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Choice
          label="Rows to edit"
          options={SURFACES}
          value={surface}
          onChange={setSurface}
          className="pointer-coarse:*:h-9"
        />

        <div role="group" aria-label="Row layout" className="flex gap-1">
          {LOOKS.map(([id, name]) => (
            <Button
              key={id}
              size="xs"
              variant="ghost-muted"
              aria-pressed={matches(layout, PRESETS[id])}
              className="aria-pressed:bg-primary/10 aria-pressed:text-primary pointer-coarse:h-9 pointer-coarse:after:min-h-auto"
              onClick={() => {
                change(PRESETS[id]);
              }}
            >
              {name}
            </Button>
          ))}
        </div>
      </div>

      <div
        className="grid grid-cols-[minmax(0,1fr)] justify-items-center rounded-lg border border-edge bg-muted/40 py-2"
        role="group"
        aria-label="Preview"
      >
        <RowPreview layout={layout} surface={surface} />
      </div>

      <Editor key={surface} layout={layout} change={change} />

      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-xs text-muted-foreground">
        <label htmlFor={keepId} className="flex cursor-pointer items-center gap-2">
          <Switch
            id={keepId}
            size="sm"
            checked={layout.keep}
            onCheckedChange={(keep) => {
              change({ ...layout, keep });
            }}
          />{" "}
          Keep empty lines
        </label>

        <Button
          size="xs"
          variant="ghost-muted"
          disabled={matches(layout, DEFAULTS[surface])}
          onClick={() => {
            change(DEFAULTS[surface]);
          }}
        >
          <Undo2Icon aria-hidden />
          Reset to default
        </Button>
      </div>
    </div>
  );
}

interface EditorProps {
  readonly layout: Layout;
  readonly change: (next: Layout) => void;
}

interface Field {
  readonly lane: Lane;
  readonly index: number;
  readonly token: Token;
  readonly id: string;
}

function Editor({ layout, change }: EditorProps) {
  const [held, setHeld] = useState<{ readonly field: Field; readonly to: Lane; readonly position: number }>();

  // Positions at the start of the drag tell even two spacers on one line apart.
  const fields = LANES.flatMap((lane) =>
    layout[lane].map((token, index) => ({
      lane,
      index,
      token,
      id: token === "spacer" ? `${lane}:${index}` : itemId(token),
    })),
  );

  const lineOf = (lane: Lane) => fields.filter((field) => field.lane === lane && field.id !== held?.field.id);
  const hasRoom = fields.filter((field) => field.token === "spacer").length < 6;

  return (
    <div className="grid gap-1.5">
      <DragBetween
        onOver={(id, place) => {
          const field = fields.find((one) => one.id === id);

          if (field === undefined) {
            return;
          }

          if (place === undefined) {
            setHeld({ field, to: field.lane, position: field.index });
            return;
          }

          for (const to of LANES) {
            const line = lineOf(to);

            if (place === to) {
              setHeld({ field, to, position: line.length });
              return;
            }

            const position = line.findIndex((one) => place === `before:${one.id}` || place === `after:${one.id}`);
            if (position !== -1) {
              setHeld({ field, to, position: place.startsWith("after:") ? position + 1 : position });
              return;
            }
          }
        }}
        onEnd={(dropped) => {
          if (dropped && held !== undefined) {
            change(move(layout, held.field.lane, held.field.index, held.to, held.position));
          }

          setHeld(undefined);
        }}
      >
        {LANES.map((lane) => {
          const line = lineOf(lane);

          return (
            <Line
              key={lane}
              lane={lane}
              isOver={held?.to === lane}
              layout={layout}
              change={change}
              hasRoom={hasRoom}
              fields={held?.to === lane ? line.toSpliced(held.position, 0, held.field) : line}
            />
          );
        })}
      </DragBetween>
    </div>
  );
}

interface LineProps extends EditorProps {
  readonly lane: Lane;
  readonly isOver: boolean;
  readonly hasRoom: boolean;
  readonly fields: ReadonlyArray<Field>;
}

function Line({ lane, isOver, fields, layout, change, hasRoom }: LineProps) {
  const drop = useDropPlace(lane);
  const label = LINES[lane];

  return (
    <div
      ref={drop}
      role="group"
      aria-label={label}
      className={cn(
        "flex min-h-10 items-center gap-2 rounded-lg border border-edge px-2 py-1 text-xs",
        lane === "hidden" && "border-dashed bg-muted/30",
        isOver && "border-primary/60 bg-primary/5",
      )}
    >
      <span className="w-12 shrink-0 font-medium text-muted-foreground">{label}</span>

      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        {fields.map((field) => (
          <Chip key={field.id} field={field} layout={layout} change={change} />
        ))}
      </div>

      {lane !== "hidden" && (
        <Button
          size="xs"
          variant="ghost-muted"
          aria-label={`Add spacer to ${label}`}
          disabled={!hasRoom}
          className="max-sm:size-8"
          onClick={() => {
            change(addSpacer(layout, lane));
          }}
        >
          <PlusIcon />
          <span className="max-sm:hidden">Spacer</span>
        </Button>
      )}
    </div>
  );
}

function Chip({ field: { id, token, lane, index }, layout, change }: EditorProps & { readonly field: Field }) {
  const [open, setOpen] = useState(false);
  const { setItem, listeners, style } = useDraggedBetween(id);
  const before = useDropPlace(`before:${id}`);
  const after = useDropPlace(`after:${id}`);

  const kind = itemId(token);
  const label = LABELS[kind];
  const forms = kind === "title" || kind === "environment" ? FORMS[kind] : undefined;

  const save = (next: Layout) => {
    setOpen(false);
    change(next);
  };

  return (
    <div ref={setItem} style={style} className="relative">
      <span ref={before} className="pointer-events-none absolute -inset-y-0.5 -start-1 end-1/2" />
      <span ref={after} className="pointer-events-none absolute -inset-y-0.5 start-1/2 -end-1" />

      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          {...listeners}
          render={
            <Button
              size="xs"
              variant="outline"
              aria-label={`Edit ${label}`}
              className={cn(
                "cursor-grab gap-1 px-1.5 text-xs pointer-coarse:h-9 pointer-coarse:after:min-h-auto",
                kind === "spacer" && "border-dashed text-muted-foreground",
              )}
            />
          }
        >
          <GripVerticalIcon aria-hidden className="size-3 text-faint-foreground" />
          {label}
          {forms !== undefined && (
            <span className="text-faint-foreground">{forms.find((form) => form.id === token)?.name}</span>
          )}
          <ChevronDownIcon aria-hidden className="size-3" />
        </PopoverTrigger>

        <PopoverPopup padding="compact" aria-label={label}>
          <div className="grid gap-2">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-medium">{label}</span>
              {forms !== undefined && (
                <Choice<Token>
                  label={`${label} style`}
                  options={forms}
                  value={token}
                  onChange={(form) => {
                    save(changeForm(layout, form));
                  }}
                />
              )}
            </div>

            <div className="flex gap-1">
              <Button
                size="sm"
                variant="outline"
                className="flex-1"
                disabled={index === 0}
                onClick={() => {
                  save(move(layout, lane, index, lane, index - 1));
                }}
              >
                <ArrowLeftIcon />
                Move left
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="flex-1"
                disabled={index === layout[lane].length - 1}
                onClick={() => {
                  save(move(layout, lane, index, lane, index + 1));
                }}
              >
                Move right
                <ArrowRightIcon />
              </Button>
            </div>

            <div className="flex items-center gap-1 text-xs text-muted-foreground">
              Move to
              {LANES.filter((one) => one !== lane).map((to) => (
                <Button
                  key={to}
                  size="xs"
                  variant="secondary"
                  aria-label={`Move to ${LINES[to]}`}
                  onClick={() => {
                    save(move(layout, lane, index, to, layout[to].length));
                  }}
                >
                  {LINES[to]}
                </Button>
              ))}
            </div>

            {kind === "spacer" && (
              <Button
                size="sm"
                variant="ghost-muted"
                onClick={() => {
                  save(removeSpacer(layout, lane, index));
                }}
              >
                Remove spacer
              </Button>
            )}
          </div>
        </PopoverPopup>
      </Popover>
    </div>
  );
}
