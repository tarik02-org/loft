import { NEW_LOGIN } from "@loft/plugin/client/credentialEntered";
import type { Reason } from "@loft/utils/Reason";
import * as Effect from "effect/Effect";
import { RETENTION_SPANS, USUAL } from "@loft/domain/Retention";
import type { Retention } from "@loft/domain/Retention";
import { CopyRule } from "@loft/domain/FileSettings";
import { CPUS, DISK_GB, MEMORY_MB, ProviderId, TEMPLATE_NAME, USUAL_DISK_GB } from "@loft/domain/Template";
import type { CredentialRef } from "@loft/domain/Credential";
import type { Template } from "@loft/domain/Template";
import { useState } from "react";

import { buildOf, isLoginFor, isOfHub, registryOf, repositoryOf, tagOf } from "@loft/domain/Image";
import { areBothSomewhere, namedIn, Zones } from "@loft/domain/Zones";
import { useCredentials, useEnvironmentProviders, useZones } from "@loft/client/queries/lists";
import { useSaveTemplate } from "@loft/client/queries/machines";
import { CopyRuleField } from "#/components/environments/CopyRuleField.tsx";
import { useCredentialField, useCredentialTitles } from "@loft/plugin/kit/CredentialField";
import { FormDraft } from "@loft/plugin/kit/FormDraft";
import type { KeptForm } from "@loft/plugin/kit/FormDraft";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useZonesField } from "@loft/plugin/kit/ZonesField";
import { FormDialog } from "@loft/ui/dialogs";
import { Field, FieldGroup, Labeled, SwitchField, text } from "@loft/ui/fields";
import { Select } from "@loft/ui/select";
import * as Slug from "@loft/utils/Slug";
import { Textarea } from "@loft/ui/textarea";

const TIMES = [
  { key: "coolAfterMinutes", label: "Sleep after, minutes" },
  { key: "archiveAfterDays", label: "Archive after, days" },
  { key: "deleteAfterDays", label: "Delete after, days" },
  { key: "longestRunHours", label: "Longest command, hours" },
] as const satisfies ReadonlyArray<{ readonly key: keyof Retention; readonly label: string }>;

interface TemplateDialogProps {
  /** Without one, a new template. */
  readonly template?: Template | undefined;
  /** What a new one is kept by until it is saved. */
  readonly draftId?: string;
  readonly onClose: () => void;
}

/** What is chosen beside the fields that have names. */
const Chosen = Schema.Struct({
  provider: Schema.optionalKey(ProviderId),
  copies: Schema.optionalKey(CopyRule),
  followsTag: Schema.optionalKey(Schema.Literal(true)),
  zones: Zones,
});
const decodeChosen = Schema.decodeUnknownOption(Chosen);
const encodeChosen = Schema.encodeSync(Chosen);

export const TemplateDialog = ({ draftId, ...props }: TemplateDialogProps) => (
  <FormDraft kind="template" id={draftId}>
    {(kept) => <TemplateForm {...props} kept={kept} />}
  </FormDraft>
);

interface LoginFieldOptions {
  readonly image: string;
  readonly zones: Zones;
  readonly before: CredentialRef | undefined;
}

/** By which login the registry of an image gives it. It is not there for one that everybody gets, as most of Docker Hub. */
function useLoginField({ image, zones, before }: LoginFieldOptions) {
  const credentials = useCredentials();
  const titleOf = useCredentialTitles();
  const registry = registryOf(image);
  const fitting = credentials.filter(
    (one) => one.isOfThread !== true && one.projectId === undefined && isLoginFor(one, image),
  );
  const [only, ...others] = fitting.filter((one) => areBothSomewhere(one.zones, zones));
  const { field, choice, save } = useCredentialField({
    label: `Login for ${registry}`,
    none:
      only === undefined
        ? "None, the image is public"
        : others.length === 0
          ? `${titleOf(only.ref)}, for this site`
          : "Choose one",
    before,
    kinds: ["login"],
    ways: [{ ...NEW_LOGIN, words: { password: "Token" } }],
    fits: new Map(fitting.map(({ ref }) => [ref, `For ${registry}`])),
    name: Slug.of(registry),
    purpose: `Gets images from ${registry}`,
  });
  const isShown = image !== "" && (!isOfHub(image) || fitting.length > 0 || choice?._tag !== "None");
  return {
    field: isShown && field,
    save: <A,>(
      form: FormData,
      use: (login: CredentialRef | undefined) => Effect.Effect<A, Reason>,
    ): Effect.Effect<A, Reason> => (isShown ? save(form, use, () => use(undefined)) : use(undefined)),
  };
}

/** What a field has that may be empty. */
const numberIn = (form: FormData, name: string) => (text(form, name) === "" ? undefined : Number(text(form, name)));

interface TemplateFormProps extends Omit<TemplateDialogProps, "draftId"> {
  readonly kept: KeptForm | undefined;
}

function TemplateForm({ template, kept, onClose }: TemplateFormProps) {
  const before = Option.getOrUndefined(decodeChosen(kept?.chosen));
  const typed = kept?.fields ?? {};
  const known = useZones();
  // One of them may be gone meanwhile.
  const isKnown = before !== undefined && namedIn(before.zones).every((id) => known.some((zone) => zone.id === id));
  const environmentProviders = useEnvironmentProviders();
  const save = useSaveTemplate();
  const [provider, setProvider] = useState(template?.provider ?? before?.provider ?? environmentProviders[0]?.id);
  const zones = useZonesField({ of: "use", first: template?.zones ?? (isKnown ? before.zones : undefined) });
  const [copies, setCopies] = useState(template?.copies ?? before?.copies);
  // One that follows a tag is chosen by that, and not by the build that it has.
  const followed = template?.follows === undefined ? undefined : `${repositoryOf(template.image)}:${template.follows}`;
  const [follows, setFollows] = useState(followed !== undefined || before?.followsTag === true);
  const [image, setImage] = useState(followed ?? template?.image ?? typed["image"] ?? "");
  const login = useLoginField({ image: image.trim(), zones: zones.zones, before: template?.login });
  const usual = environmentProviders.find(({ id }) => id === provider)?.copies ?? "always";
  const atFirst = template?.provider ?? before?.provider;
  // One that is away now stays chosen.
  const offered =
    atFirst === undefined || environmentProviders.some(({ id }) => id === atFirst)
      ? environmentProviders
      : [...environmentProviders, { id: atFirst, name: atFirst }];
  return (
    <FormDialog
      title={template?.name ?? "New template"}
      description={
        template === undefined
          ? "Sandboxes are made from templates. Agents can ask for one."
          : "Existing sandboxes stay as they are until you update them."
      }
      onClose={onClose}
      onSubmit={(form) => {
        if (provider === undefined) {
          throw new Error("Add a sandbox provider first");
        }
        const [first = "~/work", ...others] = text(form, "folders")
          .split(/[\n,]/)
          .flatMap((one) => one.trim() || []);
        const diskGb = Number(text(form, "disk"));
        const [mostCpus, mostMemory, mostDiskGb] = [
          numberIn(form, "most-cpus"),
          numberIn(form, "most-memory"),
          numberIn(form, "most-disk"),
        ];
        const saved = login.save(form, (chosen) =>
          save.run({
            id: template?.id,
            name: text(form, "name"),
            provider,
            image: text(form, "image"),
            cpus: Number(text(form, "cpus")),
            memoryMb: Math.round(Number(text(form, "memory")) * 1024),
            ...(diskGb === USUAL_DISK_GB ? {} : { diskGb }),
            growsTo: {
              ...(mostCpus === undefined ? {} : { cpus: mostCpus }),
              ...(mostMemory === undefined ? {} : { memoryMb: Math.round(mostMemory * 1024) }),
              ...(mostDiskGb === undefined ? {} : { diskGb: mostDiskGb }),
            },
            setup: text(form, "setup"),
            folders: [first, ...others],
            retention: Object.fromEntries(
              TIMES.flatMap(({ key }) => (text(form, key) === "" ? [] : [[key, Number(text(form, key))]])),
            ),
            ...(copies === undefined || copies === usual ? {} : { copies }),
            zones: zones.zones,
            ...(chosen === undefined ? {} : { login: chosen }),
            ...(follows ? { followsTag: true } : {}),
          }),
        );
        return Effect.map(saved, () => kept?.done());
      }}
      draft={kept?.of({
        words: ["name", "image", "setup"],
        chosen: encodeChosen({
          ...(provider === undefined ? {} : { provider }),
          ...(copies === undefined ? {} : { copies }),
          ...(follows ? { followsTag: true } : {}),
          zones: zones.zones,
        }),
      })}
    >
      <Field
        label="Name"
        name="name"
        required
        {...TEMPLATE_NAME}
        placeholder="node"
        defaultValue={template?.name ?? typed["name"]}
      />
      {offered.length > 1 && (
        <Labeled label="Sandbox provider">
          <Select options={offered.map(({ id, name }) => [id, name])} value={provider ?? null} onChange={setProvider} />
        </Labeled>
      )}
      <Field
        label="Image"
        hint="Needs bash, tar and gzip."
        name="image"
        required
        className="font-mono"
        placeholder="node:26"
        value={image}
        onChange={({ target }) => {
          setImage(target.value);
        }}
      />
      <SwitchField
        label={image.trim() === "" ? "Follow the tag" : `Follow ${tagOf(image.trim())}`}
        hint={
          follows && template !== undefined && image === followed
            ? `Now ${buildOf(template.image)}. Newer ones come in Settings → Updates.`
            : "Uses what it means now. Newer ones come in Settings → Updates."
        }
        checked={follows}
        onChange={(next) => {
          setFollows(next);
          // What it has stays what it has.
          if (template !== undefined && followed !== undefined && image === (next ? template.image : followed)) {
            setImage(next ? followed : template.image);
          }
        }}
      />
      {login.field}
      <div className="grid grid-cols-3 gap-3">
        <Field
          label="CPU"
          name="cpus"
          type="number"
          required
          {...CPUS}
          defaultValue={template?.cpus ?? typed["cpus"] ?? 2}
        />
        <Field
          label="Memory, GB"
          name="memory"
          type="number"
          required
          min={MEMORY_MB.min / 1024}
          max={MEMORY_MB.max / 1024}
          step={0.25}
          defaultValue={template === undefined ? (typed["memory"] ?? 4) : template.memoryMb / 1024}
        />
        <Field
          label="Disk, GB"
          name="disk"
          type="number"
          required
          {...DISK_GB}
          defaultValue={template === undefined ? (typed["disk"] ?? USUAL_DISK_GB) : (template.diskGb ?? USUAL_DISK_GB)}
        />
      </div>
      <FieldGroup
        label="Agents can grow it to"
        hint="They ask you for more, for anything that is empty, and before a restart."
      >
        <div className="grid grid-cols-3 gap-3">
          <Field
            label="CPU"
            name="most-cpus"
            type="number"
            {...CPUS}
            defaultValue={template?.growsTo?.cpus ?? typed["most-cpus"]}
          />
          <Field
            label="Memory, GB"
            name="most-memory"
            type="number"
            min={MEMORY_MB.min / 1024}
            max={MEMORY_MB.max / 1024}
            step={0.25}
            defaultValue={
              template?.growsTo?.memoryMb === undefined ? typed["most-memory"] : template.growsTo.memoryMb / 1024
            }
          />
          <Field
            label="Disk, GB"
            name="most-disk"
            type="number"
            {...DISK_GB}
            defaultValue={template?.growsTo?.diskGb ?? typed["most-disk"]}
          />
        </div>
      </FieldGroup>
      <Labeled label="Setup script" hint="Runs in bash in each new sandbox, and in one restored from the archive.">
        <Textarea
          name="setup"
          rows={4}
          className="font-mono text-xs"
          placeholder={"apt-get update && apt-get install -y git"}
          defaultValue={template?.setup ?? typed["setup"]}
        />
      </Labeled>
      <Labeled label="Folders to archive" hint="One per line. The archive keeps nothing else.">
        <Textarea
          name="folders"
          rows={2}
          required
          className="font-mono text-xs"
          defaultValue={template?.folders.join("\n") ?? typed["folders"] ?? "~/work"}
        />
      </Labeled>
      <FieldGroup label="Own times" hint="Empty fields use the settings. 0 means never.">
        <div className="grid grid-cols-2 gap-3">
          {TIMES.map(({ key, label }) => (
            <Field
              key={key}
              name={key}
              type="number"
              label={label}
              {...RETENTION_SPANS[key]}
              placeholder={String(USUAL[key])}
              defaultValue={template?.retention[key] ?? typed[key]}
            />
          ))}
        </div>
      </FieldGroup>
      <CopyRuleField value={copies ?? usual} onChange={setCopies} />
      {zones.field}
    </FormDialog>
  );
}
