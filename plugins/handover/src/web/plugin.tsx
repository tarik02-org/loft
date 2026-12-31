import type { ModelId } from "@loft/domain/Model";
import { ModelTasks } from "@loft/plugin/client/ModelTasks";
import type { HandoverLook } from "@loft/plugin/web/Handover";
import { Looks } from "@loft/plugin/web/Looks";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import { Select } from "@loft/ui/select";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { SummaryDetails, SummaryOptions, TASK } from "../Summary.ts";

const decodeOptions = Schema.decodeUnknownOption(SummaryOptions);
const decodeDetails = Schema.decodeUnknownOption(SummaryDetails);
/** Who has made it; `null` where one was there already, and nothing where nobody says. */
const byIn = (details: Schema.Json | undefined) =>
  Option.getOrUndefined(Option.map(decodeDetails(details), ({ by }) => by));

const USUAL = "";

const SUMMARY: HandoverLook = {
  id: "summary",
  Options: ({ value, models, isDisabled, isSetting = false, onChange }) => {
    // There it is the model of the task.
    if (isSetting) {
      return null;
    }
    const { model = USUAL } = Option.getOrElse(decodeOptions(value), (): { readonly model?: ModelId } => ({}));
    const names = new Map(models.map(({ id, name, provider }) => [id, `${name} · ${provider}`]));
    return (
      <Select<ModelId | typeof USUAL>
        aria-label="Summary by"
        disabled={isDisabled}
        value={model}
        options={[
          [USUAL, "By the default model"],
          ...[...names].map(([id, name]) => [id, `By ${name}`] as const),
          // One that is gone or turned off is still named.
          ...(model === USUAL || names.has(model) ? [] : [[model, `By ${model}`] as const]),
        ]}
        onChange={(next) => {
          onChange(next === USUAL ? {} : { model: next });
        }}
      />
    );
  },
  Before: ({ engine, details }) => {
    const by = byIn(details);
    return (
      <>
        <strong className="font-medium">{engine}</strong>{" "}
        {by === null
          ? "gets a summary that is there already, and all since"
          : `gets a summary${by === undefined ? "" : ` by ${by}`}, and the last messages`}
      </>
    );
  },
  Working: ({ details }) => {
    const by = byIn(details);
    return typeof by === "string" ? `${by} is writing a summary` : "Writing a summary";
  },
  Note: ({ engine, details }) => {
    const by = byIn(details);
    return `${engine} continues from a summary${typeof by === "string" ? ` by ${by}` : ""}`;
  },
  Part: ({ text, details }) => {
    const by = byIn(details);
    return (
      <div className="grid gap-2">
        {typeof by === "string" && <p className="text-xs text-muted-foreground">Summarized by {by}</p>}
        <pre className="font-mono text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap">{text}</pre>
      </div>
    );
  },
};

const BRIEF: HandoverLook = {
  id: "brief",
  Before: ({ engine }) => (
    <>
      <strong className="font-medium">{engine}</strong> gets the start and the end, and looks up the rest
    </>
  ),
  Note: ({ engine }) => `${engine} continues from the start and the end, and looks up the rest`,
};

/** How these ways look. */
export const handoverWebPlugin = WebPlugin.make({
  id: "handover",
  name: "Handoff summaries",
  description: "Shows handoff summaries, and lets you choose who writes them.",
  layer: Layer.mergeAll(
    ModelTasks.add(TASK),
    Looks.add({ of: "handover", ...SUMMARY }),
    Looks.add({ of: "handover", ...BRIEF }),
  ),
});

export default handoverWebPlugin;
