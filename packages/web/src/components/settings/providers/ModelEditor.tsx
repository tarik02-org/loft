import { unheard } from "@loft/utils/answering";
import { Effort, Modality } from "@loft/domain/Model";
import type { OwnModel, ProviderModel } from "@loft/domain/Provider";
import { Button } from "@loft/ui/button";
import { Input } from "@loft/ui/input";
import { cn } from "@loft/ui/utils";
import { Undo2Icon } from "lucide-react";
import { omit } from "effect/Struct";
import * as Equal from "effect/Equal";
import { useState } from "react";
import type { ReactNode } from "react";

import { EFFORTS } from "@loft/client/models/efforts";
import { Select } from "@loft/ui/select";
import { useUnsaved } from "@loft/ui/unsaved";
import {
  MODALITIES,
  PROTOCOL_OPTIONS,
  PROTOCOLS,
  priceDraft,
  priceFrom,
  sourceOf,
  tierLines,
} from "@loft/client/models/providerModels";
import { allTokens } from "@loft/domain/usageWords";

type Field = Exclude<keyof OwnModel, "isOffered">;

const NOT_KNOWN = "Unknown";

interface RowProps {
  readonly label: string;
  /** Nothing where its field says that it is not known. */
  readonly source: string | undefined;
  /** Given when a person has said it. */
  readonly onReset: (() => void) | undefined;
  readonly children: ReactNode;
}

const Row = ({ label, source, onReset, children }: RowProps) => (
  <div className="grid gap-1 sm:grid-cols-[8rem_minmax(0,1fr)_11rem] sm:items-center sm:gap-3">
    <span className="text-xs text-muted-foreground">{label}</span>
    {children}
    <span
      className={cn(
        "flex min-h-5 items-center gap-1 text-xs",
        source === NOT_KNOWN ? "text-warning-foreground" : "text-muted-foreground",
      )}
    >
      {source}
      {onReset !== undefined && (
        <Button
          size="icon-micro"
          variant="ghost-muted"
          aria-label={`Reset: ${label}`}
          title="Reset to default"
          onClick={onReset}
        >
          <Undo2Icon className="size-3" />
        </Button>
      )}
    </span>
  </div>
);

interface ChoicesProps<Choice extends string> {
  readonly all: ReadonlyArray<Choice>;
  readonly names: Readonly<Record<Choice, string>>;
  readonly chosen: ReadonlyArray<Choice>;
  /** Nothing once none is left. */
  readonly onChange: (chosen: readonly [Choice, ...ReadonlyArray<Choice>] | undefined) => void;
}

function Choices<Choice extends string>({ all, names, chosen, onChange }: ChoicesProps<Choice>) {
  return (
    <div className="flex flex-wrap gap-1">
      {all.map((choice) => {
        const isOn = chosen.includes(choice);
        return (
          <button
            key={choice}
            type="button"
            aria-pressed={isOn}
            className={cn(
              "h-6 cursor-pointer rounded-md border px-1.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
              isOn ? "border-primary/50 bg-primary/10" : "text-muted-foreground hover:bg-accent",
            )}
            onClick={() => {
              const [first, ...more] = all.filter((one) => (one === choice ? !isOn : chosen.includes(one)));
              onChange(first === undefined ? undefined : [first, ...more]);
            }}
          >
            {names[choice]}
          </button>
        );
      })}
    </div>
  );
}

const PRICES = [
  ["input", "In"],
  ["output", "Out"],
  ["cacheRead", "Cache read"],
  ["cacheWrite", "Cache write"],
] as const;

/** What this asks for. Whether a model is offered is a switch beside it, which may be pressed meanwhile. */
type Said = Omit<OwnModel, "isOffered">;

interface ModelEditorProps {
  readonly model: ProviderModel;
  readonly isSaving: boolean;
  readonly error: string | undefined;
  /** Answers whether it was saved. */
  readonly onSave: (said: Said) => Promise<boolean>;
  readonly onCancel: () => void;
}

/** What a person says of a model, beside what is known of it. */
export function ModelEditor({ model, isSaving, error, onSave, onCancel }: ModelEditorProps) {
  const { usual } = model;
  const [begun] = useState<Said>(() => omit(model.own, ["isOffered"]));
  const { price: saidPrice, ...others } = begun;
  const [said, setOwn] = useState<Omit<Said, "price">>(others);
  const [draft, setDraft] = useState(() => priceDraft(saidPrice));
  const price = priceFrom(draft, usual.price);
  const own: Said = { ...said, ...(price === undefined || price === "incomplete" ? {} : { price }) };
  useUnsaved(price === "incomplete" || !Equal.equals(own, begun), {
    name: usual.name,
    isUnsaved: () => !isSaving,
    canBeSaved: () => price !== "incomplete",
    save: () => onSave(own),
    discard: onCancel,
  });
  const say = (change: Omit<Said, "price">) => {
    setOwn((before) => ({ ...before, ...change }));
  };
  const drop = (field: Field) => {
    if (field === "price") {
      setDraft({});
      return;
    }
    setOwn((before) => omit(before, [field]));
  };
  const rowOf = (field: Field) => ({
    source: sourceOf({ ...model, own }, field),
    onReset:
      own[field] === undefined
        ? undefined
        : () => {
            drop(field);
          },
  });
  const number = (field: "window" | "longestInput" | "longestAnswer", label: string) => {
    const known = usual[field];
    const row = rowOf(field);
    const isUnknown = row.source === NOT_KNOWN;
    return (
      <Row label={label} {...row} source={isUnknown ? undefined : row.source}>
        <Input
          size="sm"
          type="number"
          min={1}
          aria-label={label}
          value={own[field] ?? ""}
          placeholder={known !== null ? allTokens(known) : isUnknown ? NOT_KNOWN : ""}
          onChange={({ currentTarget: { value } }) => {
            const count = Math.floor(Number(value));
            if (value === "" || count < 1) {
              drop(field);
            } else {
              say({ [field]: count });
            }
          }}
        />
      </Row>
    );
  };
  const efforts = own.efforts ?? usual.efforts ?? [];
  const modalities = (field: "takes" | "makes", label: string) => {
    const row = rowOf(field);
    return (
      <Row label={label} {...row}>
        <Choices
          all={Modality.literals}
          names={MODALITIES}
          chosen={own[field] ?? usual[field] ?? []}
          onChange={(some) => {
            if (some === undefined) {
              drop(field);
            } else {
              say({ [field]: some });
            }
          }}
        />
      </Row>
    );
  };

  return (
    <form
      aria-label={`Details of ${usual.name}`}
      onSubmit={(event) => {
        event.preventDefault();
        if (price !== "incomplete") {
          unheard(onSave(own));
        }
      }}
      className="mx-2 mt-1 mb-2 grid gap-3 rounded-md border border-border bg-muted/20 p-3"
    >
      <Row label="Shown as" {...rowOf("name")}>
        <Input
          size="sm"
          autoFocus
          aria-label="Shown as"
          value={own.name ?? ""}
          placeholder={usual.name}
          onChange={({ currentTarget: { value } }) => {
            if (value.trim() === "") {
              drop("name");
            } else {
              say({ name: value });
            }
          }}
        />
      </Row>
      <Row label="Protocol" {...rowOf("protocol")}>
        <Select
          aria-label="Protocol"
          value={own.protocol ?? ""}
          options={[["", PROTOCOLS[usual.protocol]], ...PROTOCOL_OPTIONS.filter(([id]) => id !== usual.protocol)]}
          onChange={(value) => {
            if (value === "") {
              drop("protocol");
            } else {
              say({ protocol: value });
            }
          }}
        />
      </Row>
      {number("window", "Context window")}
      {number("longestInput", "Longest input")}
      {number("longestAnswer", "Longest answer")}
      <Row label="Thinking" {...rowOf("efforts")}>
        <Choices
          all={Effort.literals}
          names={EFFORTS}
          chosen={efforts}
          onChange={(some) => {
            if (some === undefined) {
              drop("efforts");
            } else {
              say({ efforts: some });
            }
          }}
        />
      </Row>
      {modalities("takes", "Takes in")}
      {modalities("makes", "Makes")}
      <Row label="Price, $ per 1M" {...rowOf("price")}>
        <div className="grid grid-cols-2 gap-1.5 lg:grid-cols-4">
          {PRICES.map(([kind, label]) => (
            <label key={kind} className="grid gap-0.5 text-2xs text-muted-foreground">
              {label}
              <Input
                size="sm"
                type="number"
                min={0}
                step="any"
                aria-label={`Price: ${label}`}
                value={draft[kind] ?? ""}
                placeholder={
                  usual.price === null ? (kind.startsWith("cache") ? "Same as In" : "?") : String(usual.price[kind])
                }
                onChange={({ currentTarget: { value } }) => {
                  setDraft({ ...draft, [kind]: value });
                }}
              />
            </label>
          ))}
        </div>
      </Row>
      {tierLines({ usual, own }).map((line) => (
        <p key={line} className="text-xs text-muted-foreground tabular-nums sm:pl-[8.75rem]">
          {line}
        </p>
      ))}
      {own.price !== undefined && usual.price !== null && usual.price.tiers.length > 0 && (
        <p className="text-xs text-muted-foreground sm:pl-[8.75rem]">Your price applies at any context size.</p>
      )}
      {price === "incomplete" && (
        <p className="text-xs text-warning-foreground">Enter a price for both input and output.</p>
      )}
      {error !== undefined && (
        <p role="alert" className="text-xs text-error-foreground">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" type="submit" disabled={isSaving || price === "incomplete"}>
          Save
        </Button>
      </div>
    </form>
  );
}
