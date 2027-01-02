import { PresetId } from "@loft/domain/Preset";
import type { Preset } from "@loft/domain/Preset";
import { ProjectId } from "@loft/domain/Project";
import { layersOf } from "@loft/domain/Settings";
import { ZoneId } from "@loft/domain/Zone";
import { expect, it } from "vite-plus/test";

import { editing } from "./editing.ts";

const atOnce = (number: number) => ({ machines: { atOnce: number } });

it("leaves a share of sandboxes to the person where a preset says one for another place", () => {
  const zoneId = ZoneId.make("work");
  const projectId = ProjectId.make("site");
  const at = (hold: Preset["holds"][number]) => {
    const preset: Preset = {
      id: PresetId.make("p"),
      name: "Careful",
      mode: "enforced",
      priority: 1,
      holds: [hold],
      settings: atOnce(2),
    };
    const places = [{ id: projectId, name: "Site", settings: {} }];
    const { kept, editable, share } = editing(
      atOnce(5),
      layersOf({}, { id: zoneId, name: "Work", settings: {} }, places, [preset]),
    );
    return { kept, wanted: editable(atOnce(7)), share: share?.value };
  };

  for (const hold of [{ _tag: "Everywhere" }, { _tag: "Zone", zoneId }] as const) {
    expect(at(hold)).toEqual({ kept: atOnce(5), wanted: atOnce(7), share: undefined });
  }
  expect(at({ _tag: "Project", projectId })).toMatchObject({ kept: {}, wanted: {}, share: 2 });
});
