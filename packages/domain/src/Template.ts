import * as Schema from "effect/Schema";

import { SharedCredentialRef } from "./Credential.ts";
import { CopyRule } from "./FileSettings.ts";
import { nameIn, slugOf, wholeIn } from "./limits.ts";
import { Retention } from "./Retention.ts";
import { TemplateId } from "./TemplateId.ts";
import { Zones } from "./Zones.ts";

export { TemplateId };

/** What makes environments: a plugin's ID, or one that begins with it, as `microsandbox:<id>`. */
export const ProviderId = Schema.NonEmptyString.pipe(Schema.brand("ProviderId"));
export type ProviderId = typeof ProviderId.Type;

/** The plugin that a provider is from, also of one that is not there. */
export const pluginOf = (id: ProviderId): string => id.split(":", 1).join();

export const TEMPLATE_NAME = slugOf(31);
/** Environments are called after it: `node-7f3a`. */
export const TemplateName = nameIn(TEMPLATE_NAME);

/** One that is no full path starts at the home folder. */
export const Folder = Schema.String.check(
  Schema.isPattern(/^(?:~\/|\/)?[^/\0\n~][^\0\n]*$/, { description: "a folder below the home folder, or a full path" }),
);

export const CPUS = { min: 1, max: 64 } as const;
export const MEMORY_MB = { min: 256, max: 262_144 } as const;
export const DISK_GB = { min: 1, max: 1024 } as const;
/** Of one whose template says nothing. Only what is written takes room on the server. */
export const USUAL_DISK_GB = 32;

/** What an environment is made from. It keeps that, whatever becomes of the template. */
export const MachineSpec = Schema.Struct({
  provider: ProviderId,
  /** An image of a registry, as `docker pull` takes it. It must have bash, tar and gzip. */
  image: Schema.NonEmptyString.check(Schema.isPattern(/^[^\s-]\S*$/)),
  /** By which its registry gives it. Without one, the login of its zones that has the registry among its sites. */
  login: Schema.optionalKey(SharedCredentialRef),
  cpus: wholeIn(CPUS),
  memoryMb: wholeIn(MEMORY_MB),
  /** `USUAL_DISK_GB` without it. */
  diskGb: Schema.optionalKey(wholeIn(DISK_GB)),
  /** Run by bash in the home folder: on a new machine, and on one that comes back from its archive. */
  setup: Schema.String,
  /** All that an archive keeps. */
  folders: Schema.NonEmptyArray(Folder),
  retention: Retention,
  /** Of files that agents show from it. Without it, what its provider says. */
  copies: Schema.optionalKey(CopyRule),
});
export type MachineSpec = typeof MachineSpec.Type;

/** How large a machine is. */
export const MachineSize = Schema.Struct({
  cpus: MachineSpec.fields.cpus,
  memoryMb: MachineSpec.fields.memoryMb,
  diskGb: wholeIn(DISK_GB),
});
export type MachineSize = typeof MachineSize.Type;
/** The most that one may have, where somebody has said so. */
export const MostSize = Schema.Struct({
  cpus: Schema.optionalKey(MachineSize.fields.cpus),
  memoryMb: Schema.optionalKey(MachineSize.fields.memoryMb),
  diskGb: Schema.optionalKey(MachineSize.fields.diskGb),
});
export type MostSize = typeof MostSize.Type;
const SIZE_PARTS = ["cpus", "memoryMb", "diskGb"] as const satisfies ReadonlyArray<keyof MachineSize>;
/** Whether all that changes of a size grows within what somebody has said. What they said nothing of does not. */
export const isChangeWithin = (before: MachineSize, after: MachineSize, most: MostSize = {}): boolean =>
  SIZE_PARTS.every(
    (part) => after[part] === before[part] || (after[part] > before[part] && after[part] <= (most[part] ?? 0)),
  );
/** What may be no more than this, and is more already. */
export const partsOver = (size: MachineSize, most: MostSize = {}): ReadonlyArray<keyof MachineSize> =>
  SIZE_PARTS.filter((part) => size[part] > (most[part] ?? Infinity));
export const sizeOf = ({ cpus, memoryMb, diskGb = USUAL_DISK_GB }: MachineSpec): MachineSize => ({
  cpus,
  memoryMb,
  diskGb,
});

/** How large agents may make its sandboxes without asking. It counts as the template says it now, so it is no part of them. */
const growsTo = Schema.optionalKey(MostSize);

export const Template = Schema.Struct({
  id: TemplateId,
  name: TemplateName,
  /** The zones whose threads may make environments from it. */
  zones: Zones,
  ...MachineSpec.fields,
  growsTo,
  /** The tag whose newer builds are offered as updates. The image is one of them, by its digest. */
  follows: Schema.optionalKey(Schema.NonEmptyString),
});
export type Template = typeof Template.Type;
export type NewTemplate = Omit<Template, "id">;

export const SaveTemplate = Schema.Struct({
  name: TemplateName,
  zones: Zones,
  ...MachineSpec.fields,
  growsTo,
  /** Whether it is to follow the tag of its image. */
  followsTag: Schema.optionalKey(Schema.Literal(true)),
});
export type SaveTemplate = typeof SaveTemplate.Type;
