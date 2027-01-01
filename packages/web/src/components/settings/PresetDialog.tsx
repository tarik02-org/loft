import { useProjects, useZones } from "@loft/client/queries/lists";
import { useRemovePreset, useSavePreset } from "@loft/client/queries/presets";
import type { Holding } from "@loft/domain/Policy";
import type { Preset } from "@loft/domain/Preset";
import type { ZoneId } from "@loft/domain/Zone";
import { Badge } from "@loft/ui/badge";
import { Button } from "@loft/ui/button";
import { ConfirmDialog, DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { Field, FieldGroup, OneOf, text } from "@loft/ui/fields";
import { SelectSeveral } from "@loft/ui/select";
import { Tip } from "@loft/ui/Tip";
import * as Plural from "@loft/utils/Plural";
import { useNavigate } from "@tanstack/react-router";
import { LayersIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { EVERYWHERE, useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { usePlaceNames } from "#/components/permissions/usePlaceNames.ts";
import { ProjectChips } from "#/components/projects/ProjectChips.tsx";
import { presetPlace } from "#/components/settings/place.tsx";

interface PresetDialogProps {
  readonly preset?: Preset;
  readonly onClose: () => void;
}

export function PresetDialog({ preset, onClose }: PresetDialogProps) {
  const save = useSavePreset();
  const openSettings = useOpenSettings();
  const [mode, setMode] = useState<Preset["mode"]>(preset?.mode ?? "default");
  const [holds, setHolds] = useState<Preset["holds"]>(preset?.holds ?? []);

  return (
    <FormDialog
      title={preset === undefined ? "New preset" : "Edit preset"}
      onClose={onClose}
      onSubmit={async (form) => {
        const description = text(form, "description");
        const saved = await save.mutateAsync({
          presetId: preset?.id,
          wanted: {
            name: text(form, "name"),
            ...(description === "" ? {} : { description }),
            priority: Number(text(form, "priority")),
            mode,
            holds,
            settings: preset?.settings ?? {},
          },
        });
        if (preset === undefined) {
          openSettings("general", undefined, presetPlace(saved.id));
        }
      }}
    >
      <div className="grid min-w-0 items-start gap-4 sm:grid-cols-2">
        <Field label="Name" name="name" required pattern=".*\S.*" autoFocus defaultValue={preset?.name} />
        <Field label="Description" name="description" placeholder="Optional" defaultValue={preset?.description} />
        <OneOf<Preset["mode"]>
          label="Mode"
          options={[
            { id: "default", name: "Default" },
            { id: "enforced", name: "Enforced" },
          ]}
          value={mode}
          onChange={setMode}
          hint={
            mode === "default"
              ? "Zones and projects can override these settings."
              : "Locks every setting in this preset."
          }
        />
        <Field
          label="Priority"
          aria-label="Priority"
          name="priority"
          type="number"
          required
          defaultValue={preset?.priority ?? 0}
          hint={
            mode === "default"
              ? "Higher numbers win among defaults at the same place."
              : "Higher numbers win among enforced presets."
          }
        />
        <Places holds={holds} onChange={setHolds} />
      </div>
    </FormDialog>
  );
}

interface PlacesProps {
  readonly holds: Preset["holds"];
  readonly onChange: (holds: Preset["holds"]) => void;
}

function Places({ holds, onChange }: PlacesProps) {
  const zones = useZones();
  const projects = useProjects();
  const inProjects = holds.filter((one) => one._tag === "Project");
  const others = holds.filter((one) => one._tag !== "Project");

  return (
    <>
      <FieldGroup label="Zones">
        <SelectSeveral<ZoneId | typeof EVERYWHERE>
          aria-label="Zones"
          none="No zones"
          countOf={(count) => Plural.count(count, "zone")}
          options={[[EVERYWHERE, "Everywhere"], ...zones.map(({ id, name }) => [id, name] as const)]}
          value={others.map((one) => (one._tag === "Zone" ? one.zoneId : EVERYWHERE))}
          onChange={(ids) => {
            onChange([
              ...ids.map<Holding>((id) => (id === EVERYWHERE ? { _tag: "Everywhere" } : { _tag: "Zone", zoneId: id })),
              ...inProjects,
            ]);
          }}
        />
      </FieldGroup>
      {(projects.length > 0 || inProjects.length > 0) && (
        <FieldGroup label="Projects">
          <ProjectChips
            projectIds={inProjects.map(({ projectId }) => projectId)}
            onChange={(ids) => {
              onChange([...others, ...ids.map((projectId) => ({ _tag: "Project", projectId }) as const)]);
            }}
          />
        </FieldGroup>
      )}
    </>
  );
}

export const PresetBadge = ({ mode, priority }: Preset) => (
  <Badge variant="secondary">
    {mode === "enforced" ? "Enforced" : "Default"} · Priority {priority}
  </Badge>
);

export const DELETE_WARNING = "These settings stop applying wherever the preset is used. This can't be undone.";

export function PresetBar({ preset }: { readonly preset: Preset }) {
  const [dialog, setDialog] = useState<"edit" | "delete">();
  const close = () => setDialog(undefined);
  const remove = useRemovePreset();
  const navigate = useNavigate();
  const nameOf = usePlaceNames(preset.holds);
  const where = preset.holds.length === 0 ? "Nowhere" : preset.holds.map(nameOf).join(", ");

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-xl border bg-muted/40 py-2 ps-3 pe-2 text-sm">
      <div className="flex items-center gap-2 font-medium">
        <LayersIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <Tip says={preset.name}>
          <span className="truncate">{preset.name}</span>
        </Tip>
      </div>
      <div className="col-span-full flex items-center gap-2 sm:col-span-1 sm:ps-6">
        <PresetBadge {...preset} />
        <Tip says={where}>
          <span className="truncate text-muted-foreground">{where}</span>
        </Tip>
      </div>
      <div className="col-start-2 row-start-1 flex items-center gap-2 sm:row-end-3">
        <Button size="sm" variant="outline" onClick={() => setDialog("edit")}>
          Edit…
        </Button>
        <Tip says="Delete preset…">
          <Button size="icon-sm" variant="ghost-muted" aria-label="Delete…" onClick={() => setDialog("delete")}>
            <Trash2Icon aria-hidden />
          </Button>
        </Tip>
      </div>
      <DialogPresence>
        {dialog === "edit" ? (
          <PresetDialog preset={preset} onClose={close} />
        ) : dialog === "delete" ? (
          <ConfirmDialog
            title={`Delete ${preset.name}?`}
            description={DELETE_WARNING}
            action="Delete"
            onConfirm={async () => {
              await remove.mutateAsync(preset.id);
              await navigate({
                to: ".",
                search: (search) =>
                  search.place === presetPlace(preset.id) ? { ...search, place: undefined, row: undefined } : search,
                replace: true,
              });
            }}
            onClose={close}
          />
        ) : undefined}
      </DialogPresence>
    </div>
  );
}
