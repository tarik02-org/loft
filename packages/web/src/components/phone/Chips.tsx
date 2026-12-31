import type { EnvironmentId } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import { byId } from "@loft/domain/projectTree";
import { fullName } from "@loft/client/projects/threadList";
import { useProjects } from "@loft/client/queries/lists";
import { Sheet } from "@loft/ui/Sheet";
import { cn } from "@loft/ui/utils";
import { CheckIcon, ChevronDownIcon, CircleCheckIcon } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";

import { narrow } from "@loft/client/finding/narrowing";
import type { useNarrowing } from "@loft/client/finding/narrowing";

const CHIP =
  "flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-(--control-radius) px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4";

interface ChipProps {
  readonly isOn?: boolean;
  readonly onPress: () => void;
  readonly children: ReactNode;
}

const Chip = ({ isOn = false, onPress, children }: ChipProps) => (
  <button
    type="button"
    className={cn(CHIP, isOn ? "bg-chosen text-foreground" : "bg-secondary text-muted-foreground active:bg-accent")}
    onClick={onPress}
  >
    {children}
  </button>
);

interface TickProps {
  readonly label: string;
  readonly isOn: boolean;
  readonly onPress: () => void;
}

const Tick = ({ label, isOn, onPress }: TickProps) => (
  <button
    type="button"
    role="checkbox"
    aria-checked={isOn}
    className="flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-(--control-radius) px-3 text-start text-base outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-accent"
    onClick={onPress}
  >
    <span className="min-w-0 flex-1 truncate">{label}</span>
    {isOn && <CheckIcon aria-hidden className="size-5 shrink-0 text-link" />}
  </button>
);

interface ChooserProps<Id extends string> {
  /** What all of them are, such as `Projects`. */
  readonly title: string;
  readonly options: ReadonlyArray<{ readonly id: Id; readonly name: string }>;
  readonly chosen: ReadonlySet<Id>;
  readonly onChange: (chosen: ReadonlySet<Id>) => void;
}

/** A chip that says which are meant, and the sheet in which one says it. */
function Chooser<Id extends string>({ title, options, chosen, onChange }: ChooserProps<Id>) {
  const [isOpen, setIsOpen] = useState(false);
  const known = options.filter(({ id }) => chosen.has(id));
  const [first] = known;
  return (
    <>
      <Chip
        isOn={known.length > 0}
        onPress={() => {
          setIsOpen(true);
        }}
      >
        <span className="max-w-36 truncate">
          {first === undefined ? title : known.length === 1 ? first.name : `${known.length} ${title.toLowerCase()}`}
        </span>
        <ChevronDownIcon aria-hidden />
      </Chip>
      <Sheet open={isOpen} label={title} onOpenChange={setIsOpen}>
        <h2 className="px-5 pb-2 text-lg font-semibold">{title}</h2>
        <div className="px-2">
          <Tick
            label="All"
            isOn={known.length === 0}
            onPress={() => {
              onChange(new Set());
            }}
          />
          <hr className="mx-3 my-1.5 border-edge" />
          {options.map(({ id, name }) => (
            <Tick
              key={id}
              label={name}
              isOn={chosen.has(id)}
              onPress={() => {
                const next = new Set(chosen);
                if (!next.delete(id)) {
                  next.add(id);
                }
                onChange(next);
              }}
            />
          ))}
        </div>
      </Sheet>
    </>
  );
}

interface ChipsProps {
  readonly narrowing: Pick<ReturnType<typeof useNarrowing>, "offered" | "chosen">;
  readonly onSelect: (() => void) | undefined;
}

/** Above the threads: which of them are shown, and the way to several of them at once. */
export function Chips({ narrowing: { offered, chosen: narrowed }, onSelect }: ChipsProps) {
  const projects = byId(useProjects());
  return (
    <div className="flex gap-2 overflow-x-auto overflow-y-hidden px-2 py-1 bars-none">
      {offered.environments.length > 0 && (
        <Chooser<EnvironmentId>
          title="Environments"
          options={offered.environments}
          chosen={narrowed.environments}
          onChange={(chosen) => {
            narrow({ environments: chosen });
          }}
        />
      )}
      {offered.projects.length > 0 && (
        <Chooser<ProjectId>
          title="Projects"
          options={offered.projects.map(({ id }) => ({ id, name: fullName(projects, id) }))}
          chosen={narrowed.projects}
          onChange={(chosen) => {
            narrow({ projects: chosen });
          }}
        />
      )}
      {onSelect !== undefined && (
        <Chip onPress={onSelect}>
          <CircleCheckIcon aria-hidden />
          Select
        </Chip>
      )}
    </div>
  );
}
