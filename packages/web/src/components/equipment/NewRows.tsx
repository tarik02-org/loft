import type { KnownEnvironment } from "@loft/client/equipment/environments";
import { machineState } from "@loft/client/equipment/machines";
import type { Template } from "@loft/domain/Template";
import { Button } from "@loft/ui/button";
import { Spinner } from "@loft/ui/spinner";
import { STEP } from "@loft/ui/stepAlong";
import { cn } from "@loft/ui/utils";
import { CheckIcon } from "lucide-react";
import { Fragment } from "react";

import { NEW_WAYS, NOT_MADE, OF_TEMPLATE, WAYS } from "#/components/environments/newWays.ts";
import type { NewWay } from "#/components/environments/newWays.ts";
import { CREATE } from "#/components/environments/pastLimit.ts";
import { PickerGroup } from "#/components/equipment/PickerGroup.tsx";
import { ROW } from "#/components/equipment/pickerRow.ts";

/** What became of a press on a template. */
export type Making =
  | { readonly _tag: "Asked" }
  | {
      readonly _tag: "Failed";
      readonly why: string;
      /** Whether a person can have it all the same. */
      readonly mayPass: boolean;
    }
  /** It is attached, and may still be on its way, or not get there. */
  | { readonly _tag: "Made"; readonly environment: KnownEnvironment };

interface Told {
  readonly says: string;
  readonly is: "coming" | "there" | "wrong";
}
const toldOf = (making: Making): Told => {
  switch (making._tag) {
    case "Asked":
      return { says: "Creating", is: "coming" };
    case "Failed":
      return { says: `${NOT_MADE}: ${making.why}`, is: "wrong" };
    case "Made": {
      const { name, machine } = making.environment;
      const tone = machine === undefined ? undefined : machineState(machine).tone;
      return tone === "trouble"
        ? { says: `${name}: ${machine?.problem ?? "Lost"}`, is: "wrong" }
        : tone === "moving"
          ? { says: `Creating ${name}`, is: "coming" }
          : { says: `Added ${name}`, is: "there" };
    }
  }
};

/** It comes below the row that was pressed, which may be the last in sight. */
const bringIntoSight = (button: HTMLElement | null) => {
  button?.scrollIntoView({ block: "nearest" });
};

interface NewRowsProps {
  readonly templates: ReadonlyArray<Template>;
  readonly makingOf: (template: Template) => Making | undefined;
  readonly onMake: (template: Template, anyway?: boolean) => void;
  readonly onWay: (way: NewWay) => void;
  /** Whether there is nothing above it. */
  readonly isAlone: boolean;
}

/** All that a new environment can be: a press on a template makes a sandbox there and then, and its row says so. */
export function NewRows({ templates, makingOf, onMake, onWay, isAlone }: NewRowsProps) {
  return (
    <PickerGroup title="New" isAlone={isAlone}>
      {templates.map((template) => {
        const making = makingOf(template);
        const told = making === undefined ? undefined : toldOf(making);
        // The focus stays on it, which it would not if it were off.
        const isTaken = making !== undefined && making._tag !== "Failed";
        return (
          <Fragment key={template.id}>
            <button
              {...STEP}
              type="button"
              aria-disabled={isTaken}
              className={cn(ROW, "w-full flex-wrap gap-y-0", isTaken && "cursor-default hover:bg-transparent")}
              onClick={() => {
                if (!isTaken) {
                  onMake(template);
                }
              }}
            >
              <OF_TEMPLATE.icon aria-hidden className="size-4 shrink-0 text-icon-muted" />
              <span className="min-w-12 flex-1 truncate">{template.name}</span>
              {told?.is !== "wrong" && (
                <span
                  role="status"
                  className="flex max-w-3/5 min-w-0 items-center gap-1.5 text-xs text-muted-foreground max-md:text-sm"
                >
                  {told?.is === "coming" && <Spinner size="xs" tone="muted" />}
                  {told?.is === "there" && <CheckIcon aria-hidden className="size-3 shrink-0" />}
                  <span className="truncate">{told?.says ?? OF_TEMPLATE.detail}</span>
                </span>
              )}
              {told?.is === "wrong" && (
                <span
                  role="alert"
                  className="w-full ps-6 pb-1.5 text-xs wrap-anywhere text-error-foreground max-md:ps-7"
                >
                  {told.says}
                </span>
              )}
            </button>
            {making?._tag === "Failed" && making.mayPass && (
              <Button
                ref={bringIntoSight}
                {...STEP}
                size="xs"
                variant="outline"
                className="ms-8 mb-1.5 max-md:ms-9 pointer-coarse:h-10"
                onClick={() => {
                  onMake(template, true);
                }}
              >
                {CREATE}
              </Button>
            )}
          </Fragment>
        );
      })}
      {WAYS.map((way) => {
        const { title, icon: Icon } = NEW_WAYS[way];
        return (
          <button
            key={way}
            {...STEP}
            type="button"
            className={cn(ROW, "w-full")}
            onClick={() => {
              onWay(way);
            }}
          >
            <Icon aria-hidden className="size-4 shrink-0 text-icon-muted" />
            {title}
          </button>
        );
      })}
    </PickerGroup>
  );
}
