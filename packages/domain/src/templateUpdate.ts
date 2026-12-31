import * as Equal from "effect/Equal";

import { isSameImage } from "./Image.ts";
import { MachineSpec, USUAL_DISK_GB } from "./Template.ts";

export type SpecPart = keyof MachineSpec;
// SAFETY: these are the keys of that struct.
const PARTS = Object.keys(MachineSpec.fields) as ReadonlyArray<SpecPart>;
/** What is only there in a machine that is made with it. */
const MADE_WITH: ReadonlySet<SpecPart> = new Set(["provider", "image", "setup"]);

const partOf = (spec: MachineSpec, part: SpecPart) => spec[part] ?? (part === "diskGb" ? USUAL_DISK_GB : undefined);
const isSame = (part: SpecPart, one: MachineSpec, other: MachineSpec) =>
  part === "image" ? isSameImage(one.image, other.image) : Equal.equals(partOf(one, part), partOf(other, part));

export interface TemplateUpdate {
  /** What the machine is to be then. */
  readonly spec: MachineSpec;
  /** What becomes different of it, in the order of a template. */
  readonly parts: ReadonlyArray<SpecPart>;
  /** Whether it has to be made anew for that, with the folders that its archive keeps. */
  readonly isAnew: boolean;
}

/** What stays of a machine that is made anew: the folders that it had, and those that it gets. */
export const foldersThatStay = (
  before: Pick<MachineSpec, "folders">,
  after: Pick<MachineSpec, "folders">,
): ReadonlyArray<string> => [...new Set([...before.folders, ...after.folders])];

interface FromTemplate {
  readonly spec: MachineSpec;
  /** What its template said when it was made, or updated last. */
  readonly fromTemplate?: MachineSpec | null;
}

/**
 * What its template says by now of a machine that was made from it; nothing where that is what it is. What a person has
 * changed of this one alone stays.
 */
export function templateUpdate(
  { spec, fromTemplate }: FromTemplate,
  template: MachineSpec,
): TemplateUpdate | undefined {
  const before = fromTemplate ?? spec;
  const parts = PARTS.filter((part) => !isSame(part, template, before) && isSame(part, spec, before));
  if (parts.length === 0) {
    return undefined;
  }
  const next = Object.fromEntries(
    PARTS.flatMap((part) => {
      const value = parts.includes(part) ? template[part] : spec[part];
      return value === undefined ? [] : [[part, value]];
    }),
  );
  return {
    // SAFETY: each part is that of one of both, and what a spec must have, both have.
    spec: next as unknown as MachineSpec,
    parts,
    isAnew:
      parts.some((part) => MADE_WITH.has(part)) ||
      (parts.includes("diskGb") && (template.diskGb ?? USUAL_DISK_GB) < (spec.diskGb ?? USUAL_DISK_GB)),
  };
}
