import type { ModelTask } from "@loft/domain/ModelTask";
import { settingsParts } from "@loft/domain/SettingsPart";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const ID = "suggestions";
export const NAME = "Suggestions";
export const DESCRIPTION = "Suggests your next message in the empty message field.";

export const TASK: ModelTask = { name: `${ID}/model`, title: NAME };

const Turned = Schema.Literals(["on", "off"]);
export const NEXT = `${ID}/next`;
export const CHOICES = [
  { value: "on", name: "On" },
  { value: "off", name: "Off" },
] as const satisfies ReadonlyArray<{ readonly value: typeof Turned.Type; readonly name: string }>;

const decodeTurned = Schema.decodeUnknownOption(Turned);
export const isOn = (said: unknown): boolean => Option.getOrElse(decodeTurned(said), () => CHOICES[0].value) === "on";

export const PARTS = settingsParts({
  suggestions: { title: "Suggestions", words: "next message guess predict grey tab field prompt" },
  suggestionsNext: { title: "Your next message", words: "suggestion guess predict grey tab field prompt" },
});
