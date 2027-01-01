import { useProjects, useTemplates, useZones } from "@loft/client/queries/lists";
import { useSavePreset } from "@loft/client/queries/presets";
import type { Holding } from "@loft/domain/Policy";
import type { Preset } from "@loft/domain/Preset";
import type { Settings } from "@loft/domain/Settings";
import { withSaid } from "@loft/domain/SettingsChange";
import type { ZoneId } from "@loft/domain/Zone";
import { Modal, ModalForm } from "@loft/ui/dialogs";
import { Field, FieldGroup, OneOf, text } from "@loft/ui/fields";
import { SelectSeveral } from "@loft/ui/select";
import { SettingsSection } from "@loft/ui/settingsLayout";
import { SearchedContext } from "@loft/ui/settingsSearch";
import * as Plural from "@loft/utils/Plural";
import { CheckIcon } from "lucide-react";
import { useState } from "react";

import { ApproverSettings } from "#/components/permissions/ApproverSettings.tsx";
import { ProjectChips } from "#/components/projects/ProjectChips.tsx";
import { PARTS as PROJECT, Repositories, TemplateSetting } from "#/components/projects/ProjectSettings.tsx";
import { glancePage } from "#/components/settings/appearance/Appearance.tsx";
import { NotificationChoices } from "#/components/settings/Notifications.tsx";
import { panelsPage } from "#/components/settings/Panels.tsx";
import { PresetPlace, usePlaceSettings } from "#/components/settings/place.tsx";
import { pluginsPage } from "#/components/settings/Plugins.tsx";
import { SettingsFields } from "#/components/settings/SettingsFields.tsx";
import { viewPage } from "#/components/settings/ThreadView.tsx";

interface PresetDialogProps {
  readonly preset: Preset | undefined;
  readonly onClose: () => void;
}

export function PresetDialog({ preset, onClose }: PresetDialogProps) {
  const save = useSavePreset();
  const [mode, setMode] = useState<Preset["mode"]>(preset?.mode ?? "default");
  const [holds, setHolds] = useState<Preset["holds"]>(preset?.holds ?? []);
  const [settings, setSettings] = useState<Settings>(preset?.settings ?? {});

  return (
    <Modal className="sm:max-w-3xl" onClose={onClose}>
      <ModalForm
        title={preset?.name ?? "New preset"}
        onCancel={onClose}
        onSaved={onClose}
        onSubmit={(form) => {
          const description = text(form, "description");
          return save.mutateAsync({
            presetId: preset?.id,
            wanted: {
              name: text(form, "name"),
              ...(description === "" ? {} : { description }),
              priority: Number(text(form, "priority")),
              mode,
              holds,
              settings,
            },
          });
        }}
      >
        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          <Field label="Name" name="name" required pattern=".*\S.*" autoFocus defaultValue={preset?.name} />
          <Field label="Description" name="description" defaultValue={preset?.description} />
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

        <SearchedContext value={undefined}>
          <PresetPlace value={{ value: settings, onChange: setSettings }}>
            <PresetFields settings={settings} />
          </PresetPlace>
        </SearchedContext>
      </ModalForm>
    </Modal>
  );
}

interface PlacesProps {
  readonly holds: Preset["holds"];
  readonly onChange: (holds: Preset["holds"]) => void;
}

const EVERYWHERE = "everywhere";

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

const SECTIONS = [
  {
    id: "general",
    name: "General",
    keys: [
      "settleAfterDays",
      "settleWhenDone",
      "settleDoneAfterHours",
      "eventWakesPerMinute",
      "eventWakesPerHour",
      "startedAtOnce",
      "isQuiet",
    ],
  },
  { id: "environments", name: PROJECT.work.title, keys: ["machines", "template", "repositories"] },
  {
    id: "agents",
    name: "Agents",
    keys: [
      "instructions",
      "model",
      "effort",
      "subagentModel",
      "smallModel",
      "imageModel",
      "handover",
      "handoverOptions",
      "providers",
      "engines",
      "restrictions",
      "pluginOptions",
      "modelSettings",
      "limits",
      "commits",
      "equipment",
      "mains",
    ],
  },
  { id: "permissions", name: "Permissions", keys: ["level", "approver", "approverInstructions", "unanswered"] },
  { id: "notifications", name: "Notifications", keys: ["notifications"] },
  { id: "plugins", name: pluginsPage.title, keys: ["plugins"] },
  { id: "view", name: viewPage.title, keys: ["view"] },
  { id: "panels", name: panelsPage.title, keys: ["panels"] },
  { id: "glance", name: glancePage.title, keys: ["glance"] },
] as const;

type Section = (typeof SECTIONS)[number]["id"];

function SectionFields({ section }: { readonly section: Section }) {
  const { settings: value, kept, inherited, change, changed } = usePlaceSettings();
  const templates = useTemplates();
  const editing = { value, kept, inherited, onChange: change, onSave: changed };

  switch (section) {
    case "plugins":
      return <pluginsPage.body />;
    case "view":
      return <viewPage.body />;
    case "panels":
      return <panelsPage.body />;
    case "glance":
      return <glancePage.body />;
    case "notifications":
      return <NotificationChoices />;
    case "general":
    case "agents":
      return <SettingsFields section={section} {...editing} />;
    case "permissions":
      return (
        <>
          <SettingsFields section={section} {...editing} />
          <ApproverSettings {...editing} />
        </>
      );
    case "environments":
      return (
        <>
          {(templates.length > 0 || value.template !== undefined) && (
            <SettingsSection {...PROJECT.work}>
              <TemplateSetting {...editing} />
            </SettingsSection>
          )}
          <Repositories
            own={value.repositories ?? []}
            inherited={[]}
            onChange={(repositories) => change(withSaid(value, { repositories }))}
          />
          <SettingsFields section={section} {...editing} />
        </>
      );
  }
}

function PresetFields({ settings }: { readonly settings: Settings }) {
  const [section, setSection] = useState<Section>("general");

  return (
    <div className="flex min-w-0 flex-col gap-5 border-t pt-5">
      <OneOf<Section>
        label="Settings"
        hint="Only settings you change are included. Reset one to leave it out."
        options={SECTIONS.map(({ id, name, keys }) => ({
          id,
          name,
          mark: (
            <CheckIcon
              aria-hidden
              className="me-1 size-3.5"
              visibility={keys.some((key) => settings[key] !== undefined) ? "visible" : "hidden"}
            />
          ),
        }))}
        value={section}
        onChange={setSection}
      />
      <SectionFields section={section} />
    </div>
  );
}
