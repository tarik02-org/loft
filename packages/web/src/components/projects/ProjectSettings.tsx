import * as Effect from "effect/Effect";
import { readBy } from "@loft/utils/answering";
import { useProjects, useTemplates, useZones } from "@loft/client/queries/lists";
import { useEnterZone, useEquip, useUpdateProject } from "@loft/client/queries/projects";
import type * as Project from "@loft/domain/Project";
import { repositoryOf } from "@loft/domain/Repository";
import type * as Settings from "@loft/domain/Settings";
import { repositoriesIn } from "@loft/domain/Settings";
import { withSaid } from "@loft/domain/SettingsChange";
import type { Saying } from "@loft/domain/SettingsChange";
import { settingsParts } from "@loft/domain/SettingsPart";
import { byId, lineTo } from "@loft/domain/projectTree";
import type { ZoneId } from "@loft/domain/Zone";
import { isIn } from "@loft/domain/Zones";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { Things } from "@loft/ui/Things";
import { Button } from "@loft/ui/button";
import { FormDialog } from "@loft/ui/dialogs";
import { Field, text } from "@loft/ui/fields";
import { KeptInput } from "@loft/ui/KeptInput";
import { Problem } from "@loft/ui/notes";
import { Select } from "@loft/ui/select";
import { fromOrReset, SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";

import { EnvironmentPicker } from "#/components/equipment/EnvironmentPicker.tsx";
import { ProjectFolders } from "#/components/folders/ProjectFolders.tsx";
import { useMainFolders } from "@loft/client/folders/mainFolders";
import { nameFrom } from "@loft/client/projects/branchFacts";
import { ApproverSettings } from "#/components/permissions/ApproverSettings.tsx";
import { RulesOfProject } from "#/components/permissions/RulesOfProject.tsx";
import { ProjectCredentials } from "#/components/projects/ProjectCredentials.tsx";
import { useAsk } from "#/components/projects/ProjectDialogs.tsx";
import { NotificationChoices } from "#/components/settings/Notifications.tsx";
import { usePlaceSettings } from "#/components/settings/place.tsx";
import { SettingsFields } from "#/components/settings/SettingsFields.tsx";
import { ChangedContext } from "@loft/ui/settingsSearch";
import { useContext } from "react";
import type { ReactNode } from "react";
import { SettingsLink } from "#/components/frame/SettingsLink.tsx";

export const PARTS = settingsParts({
  project: { title: "Project" },
  name: { title: "Name" },
  inside: { title: "Inside" },
  zone: {
    title: "Zone",
    description: "Its threads, and those of projects inside, can only reach what is in this zone.",
  },
  work: { title: "Where it works" },
  environments: { title: "Environments", description: "Available in this project's threads." },
  folders: { title: "Folders", description: "Commands start in the default folder." },
  template: {
    title: "Template",
    description: "Agents create sandboxes from this template unless they choose another.",
  },
  repositories: { title: "Repositories", description: "Agents are told that this project works on them." },
  credentials: {
    title: "Credentials",
    description: "Its threads, and those of projects inside, can ask for these. No other project sees its own.",
    words: "secrets tokens passwords logins keys keychain",
  },
});

/** What a project says for its threads and for all inside, with where everything else is from. Each change is kept at once. */
export function ProjectSettings({
  project,
  section,
  children,
}: {
  readonly children?: ReactNode;
  readonly project: Project.Project;
  readonly section: "general" | "environments" | "agents" | "permissions";
}) {
  const zones = useZones();
  const projects = useProjects();
  const { settings: value, kept, inherited, change, changed, problem } = usePlaceSettings();
  const ask = useAsk();
  const onlyChanged = useContext(ChangedContext);
  const update = useUpdateProject(project.id);
  const enter = useEnterZone(project.id);
  const equip = useEquip(project);
  const folders = useMainFolders(project);
  const zone = zones.find(({ id }) => id === project.zoneId);
  const known = byId(projects);
  const parents = lineTo(known, project.parentId);
  const editing = { value, kept, inherited, onChange: change, onSave: changed };
  const say = (next: Saying<Settings.Settings>) => {
    change(withSaid(value, next));
  };

  const { template } = value;
  const usualTemplate = template ?? inherited.template?.value;
  const environmentIds = equip.isPending ? equip.variables.environmentIds : project.environmentIds;
  const general = (
    <SettingsSection {...PARTS.project}>
      <SettingsRow
        {...PARTS.name}
        control={
          <KeptInput
            name={PARTS.name.title}
            aria-label="Name"
            className="w-64 max-w-full"
            value={project.name}
            onTell={(typed) =>
              typed.trim() === project.name ? undefined : update.mutateAsync({ name: nameFrom(typed) })
            }
          />
        }
      />
      <SettingsRow
        {...PARTS.inside}
        control={
          <>
            <span className="max-w-64 truncate text-sm text-muted-foreground">
              {project.parentId === null
                ? "Nothing"
                : parents.map(({ id, name }, index) => (
                    <SettingsLink key={id} projectId={id} section="general" className="hover:text-foreground">
                      {index > 0 && " / "}
                      {name}
                    </SettingsLink>
                  ))}
            </span>
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                ask({ kind: "move", projects: [project] });
              }}
            >
              Move…
            </Button>
          </>
        }
      />
      {zones.length > 1 && (
        <SettingsRow
          {...PARTS.zone}
          from={parents[0] === undefined ? undefined : { kind: "project", id: parents[0].id, name: parents[0].name }}
          control={
            <Select
              aria-label="Zone"
              className="w-40"
              // All within each other are in one, which the one at the top says.
              disabled={project.parentId !== null || enter.isPending}
              value={project.zoneId}
              options={zones.map(({ id, name }) => [id, name] as const)}
              onChange={(next) => {
                if (next !== project.zoneId) {
                  enter.mutate(next, { failed: SHOWN_HERE });
                }
              }}
            />
          }
        />
      )}
    </SettingsSection>
  );
  const environments = (
    <>
      <SettingsSection {...PARTS.work}>
        <SettingsRow
          {...PARTS.environments}
          control={
            <EnvironmentPicker
              value={{ parentId: project.parentId, environmentIds }}
              zoneId={project.zoneId}
              projectId={project.id}
              folders={folders}
              onChange={(wanted) => {
                equip.mutate(wanted, { failed: SHOWN_HERE });
              }}
            />
          }
        />
        <TemplateSetting {...editing} zoneId={project.zoneId} />
      </SettingsSection>
      {!onlyChanged && <ProjectFolders {...PARTS.folders} project={project} />}
      <Repositories
        own={value.repositories ?? []}
        inherited={repositoriesIn(inherited)}
        onChange={(repositories) => {
          say({ repositories });
        }}
      />
      {!onlyChanged && <ProjectCredentials {...PARTS.credentials} project={project} zone={zone} parents={parents} />}
    </>
  );
  const permissions = (
    <>
      {/* Below the level, which is the last of those. */}
      {!onlyChanged && <RulesOfProject project={project} zone={zone} parents={parents} template={usualTemplate} />}
      <ApproverSettings {...editing} />
    </>
  );
  return (
    <>
      <Problem error={problem} />
      <Problem error={update.error} />
      <Problem error={enter.error} />
      <Problem error={equip.error} />
      {!onlyChanged && section === "general" && general}
      {!onlyChanged && children}
      {section === "environments" && environments}
      <SettingsFields
        {...editing}
        section={section}
        zoneId={zone?.id}
        projectIds={[...parents, project].map(({ id }) => id)}
      />
      {section === "general" && <NotificationChoices />}
      {section === "permissions" && permissions}
    </>
  );
}

interface TemplateSettingProps {
  readonly value: Settings.Settings;
  readonly inherited: Settings.Resolved;
  readonly zoneId?: ZoneId;
  readonly onChange: (wanted: Settings.Settings) => void;
}

export function TemplateSetting({ value, inherited, zoneId, onChange }: TemplateSettingProps) {
  const templates = useTemplates();
  const chosen = value.template ?? inherited.template?.value;
  if (templates.length === 0 && chosen === undefined) {
    return null;
  }
  const say = (template: Settings.Settings["template"]) => {
    onChange(withSaid(value, { template }));
  };

  return (
    <SettingsRow
      {...PARTS.template}
      {...fromOrReset(value.template, inherited.template?.source, () => say(undefined))}
      control={
        <Select<NonNullable<Settings.Settings["template"]> | "">
          aria-label={PARTS.template.title}
          className="w-44"
          value={chosen ?? ""}
          options={[
            ...(chosen === undefined ? [["", "None"] as const] : []),
            ...templates
              .filter((one) => zoneId === undefined || isIn(one.zones, zoneId))
              .map(({ id, name }) => [id, name] as const),
          ]}
          onChange={(next) => {
            if (next !== "") {
              say(next);
            }
          }}
        />
      }
    />
  );
}

interface RepositoriesProps {
  readonly own: ReadonlyArray<string>;
  readonly inherited: ReadonlyArray<Settings.Said<string>>;
  readonly onChange: (own: ReadonlyArray<string>) => void;
}

export function Repositories({ own, inherited, onChange }: RepositoriesProps) {
  const named = new Set(inherited.map(({ value }) => repositoryOf(value)));
  const all: ReadonlyArray<{ readonly remote: string; readonly source?: Settings.Source }> = [
    ...inherited.map(({ value, source }) => ({ remote: value, source })),
    ...own.filter((remote) => !named.has(repositoryOf(remote))).map((remote) => ({ remote })),
  ];
  return (
    <Things
      {...PARTS.repositories}
      empty="No repositories yet."
      things={all}
      isChanged={({ source }) => source === undefined}
      keyOf={({ remote }) => remote}
      nameOf={({ remote }) => repositoryOf(remote) ?? remote}
      detail={({ remote }) => remote}
      from={({ source }) => source}
      isLasting={({ source }) => source !== undefined}
      opens={() => "nothing"}
      warning={() => "Agents are no longer told about it. The repository itself stays."}
      dialog={(_repository, onClose) => (
        <FormDialog
          title="Add repository"
          action="Add"
          onClose={onClose}
          onSubmit={(form) =>
            readBy(() => {
              const remote = text(form, "remote");
              const name = repositoryOf(remote);
              if (name === undefined) {
                throw new Error("Enter the address of a repository, such as https://github.com/acme/app");
              }
              if (!all.some((one) => repositoryOf(one.remote) === name)) {
                onChange([...own, remote]);
              }
            })
          }
        >
          <Field label="Address" name="remote" required placeholder="https://github.com/acme/app" />
        </FormDialog>
      )}
      onRemove={({ remote }) =>
        Effect.sync(() => {
          onChange(own.filter((other) => other !== remote));
        })
      }
    />
  );
}
