import type { Said, Source } from "@loft/domain/Settings";
import { expect, it } from "@effect/vitest";

import { instructionSettingParts } from "./prompt.ts";
import {
  instructionsNews,
  knownInstructionsFromParts,
  knownInstructionsOf,
  renderChangedInstructions,
} from "./instructionsSince.ts";

const said = (kind: Source["kind"], id: string | null, name: string, value: string): Said<string> => ({
  source: { kind, id, name },
  value,
});

const globalRule = (value: string) => said("global", null, "Everywhere", value);
const zoneRule = (id: string, name: string, value: string) => said("zone", id, name, value);
const projectRule = (id: string, name: string, value: string) => said("project", id, name, value);

it("round-trips instructionSettingParts back into known instructions", () => {
  const chain = [
    globalRule("Be kind.\n\nKeep diffs small."),
    zoneRule("zone-1", "Work", "No secrets in logs."),
    projectRule("proj-1", "Loft", "Run targeted tests."),
  ];
  const parts = instructionSettingParts(chain);

  expect(knownInstructionsFromParts(parts)).toEqual(knownInstructionsOf(chain));
  expect(knownInstructionsFromParts(instructionSettingParts([]))).toEqual([]);
});

it("stays silent on the first turn and on unchanged turns, and emits once on edit, add, or clear", () => {
  const initial = [projectRule("p1", "App", "Use tabs.")];
  const prompt = knownInstructionsOf(initial);

  const first = instructionsNews(initial, { known: undefined, isForgotten: false, prompt });
  const unchanged = instructionsNews(initial, { known: first.known, isForgotten: false, prompt });
  const renamed = instructionsNews([projectRule("p1", "App Renamed", "Use tabs.")], {
    known: unchanged.known,
    isForgotten: false,
    prompt,
  });

  expect(first.text).toBe("");
  expect(unchanged.text).toBe("");
  expect(renamed.text).toBe("");

  const edited = [projectRule("p1", "App", "Use spaces.")];
  const onEdit = instructionsNews(edited, { known: renamed.known, isForgotten: false, prompt });
  const afterEdit = instructionsNews(edited, { known: onEdit.known, isForgotten: false, prompt });

  expect(onEdit.text).toContain("Follow these from now on in place of the earlier ones.");
  expect(onEdit.text).toContain("## Instructions: project App");
  expect(onEdit.text).toContain("Use spaces.");
  expect(onEdit.text).not.toContain("The instructions below are from several places");
  expect(afterEdit.text).toBe("");

  const withAncestor = [projectRule("p0", "Parent", "Keep it simple."), ...edited];
  const onAncestorAdd = instructionsNews(withAncestor, { known: afterEdit.known, isForgotten: false, prompt });

  expect(onAncestorAdd.text).toContain("The instructions below are from several places, the widest first.");
  expect(onAncestorAdd.text.indexOf("## Instructions: project Parent")).toBeLessThan(
    onAncestorAdd.text.indexOf("## Instructions: project App"),
  );

  const onClear = instructionsNews([], { known: onAncestorAdd.known, isForgotten: false, prompt });
  const afterClear = instructionsNews([], { known: onClear.known, isForgotten: false, prompt });

  expect(onClear.text).toContain("There are no custom instructions any more; disregard the earlier ones.");
  expect(afterClear.text).toBe("");
});

it("detects moves to another parent or zone even when instruction text happens to match", () => {
  const inParentA = [zoneRule("z1", "Zone A", "Follow zone rules."), projectRule("pa", "Alpha", "Use strict mode.")];
  const prompt = knownInstructionsOf(inParentA);
  const first = instructionsNews(inParentA, { known: undefined, isForgotten: false, prompt });

  const inParentB = [zoneRule("z1", "Zone A", "Follow zone rules."), projectRule("pb", "Beta", "Use strict mode.")];
  const afterParentMove = instructionsNews(inParentB, { known: first.known, isForgotten: false, prompt });

  expect(afterParentMove.text).toContain("## Instructions: project Beta");
  expect(afterParentMove.text).toContain("Use strict mode.");

  const inZoneB = [zoneRule("z2", "Zone B", "Follow zone rules."), projectRule("pb", "Beta", "Use strict mode.")];
  const afterZoneMove = instructionsNews(inZoneB, { known: afterParentMove.known, isForgotten: false, prompt });

  expect(afterZoneMove.text).toContain("## Instructions: zone Zone B");
});

it("re-delivers after compaction only when active instructions differ from the initial prompt", () => {
  const initial = [projectRule("p1", "App", "Rule 1.")];
  const updated = [projectRule("p1", "App", "Rule 2.")];
  const prompt = knownInstructionsOf(initial);

  // Never changed: compaction does not need to re-send what is still in the initial system prompt.
  const quiet = instructionsNews(initial, { known: prompt, isForgotten: true, prompt });
  expect(quiet.text).toBe("");

  // Changed earlier and then compacted away: must re-deliver so the agent does not revert to the initial prompt.
  const restated = instructionsNews(updated, { known: knownInstructionsOf(updated), isForgotten: true, prompt });
  expect(restated.text).toContain("Rule 2.");

  // Once re-delivered (no longer forgotten), subsequent turns stay silent.
  const settled = instructionsNews(updated, { known: restated.known, isForgotten: false, prompt });
  expect(settled.text).toBe("");
});

it("handles pre-existing sessions with no prior known state when instructions changed since the prompt", () => {
  const prompt = knownInstructionsOf([globalRule("Old global.")]);
  const current = [globalRule("New global.")];

  const update = instructionsNews(current, { known: undefined, isForgotten: false, prompt });
  expect(update.text).toContain("## Instructions: for everything");
  expect(update.text).toContain("New global.");
  expect(renderChangedInstructions([])).toContain("disregard the earlier ones");
});
