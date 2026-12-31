import * as Effect from "effect/Effect";
import { readBy } from "@loft/utils/answering";
import { useProjects, useSettings, useTemplates, useZones } from "@loft/client/queries/lists";
import { useConfigureProject, useEnterZone, useEquip, useUpdateProject } from "@loft/client/queries/projects";
import { GLANCE } from "@loft/domain/Glance";
import type * as Project from "@loft/domain/Project";
import { repositoryOf } from "@loft/domain/Repository";
import type * as Settings from "@loft/domain/Settings";
import { layersOf, repositoriesIn, resolve } from "@loft/domain/Settings";
import { withSaid } from "@loft/domain/SettingsChange";
import type { Saying } from "@loft/domain/SettingsChange";
import { settingsParts } from "@loft/domain/SettingsPart";
import { byId, lineTo } from "@loft/domain/projectTree";
import { isIn } from "@loft/domain/Zones";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { Fold } from "@loft/ui/Fold";
import { Things } from "@loft/ui/Things";
import { Button } from "@loft/ui/button";
import { FormDialog } from "@loft/ui/dialogs";
import { Field, text } from "@loft/ui/fields";
import { KeptInput } from "@loft/ui/KeptInput";
import { Problem } from "@loft/ui/notes";
import { Select } from "@loft/ui/select";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { Switch } from "@loft/ui/switch";

import { EnvironmentPicker } from "#/components/equipment/EnvironmentPicker.tsx";
import { ProjectFolders } from "#/components/folders/ProjectFolders.tsx";
import { useMainFolders } from "@loft/client/folders/mainFolders";
import { ArrangeList } from "#/components/glance/ArrangeList.tsx";
import { useArrangement } from "@loft/client/glance/useArrangement";
import { nameFrom } from "@loft/client/projects/branchFacts";
import { ApproverInstructions } from "#/components/permissions/ApproverInstructions.tsx";
import { RulesOfProject } from "#/components/permissions/RulesOfProject.tsx";
import { useHasApprover } from "#/components/permissions/useApprovers.ts";
import { ProjectCredentials } from "#/components/projects/ProjectCredentials.tsx";
import { useAsk } from "#/components/projects/ProjectDialogs.tsx";
import { SettingsFields } from "#/components/settings/SettingsFields.tsx";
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
  glance: { title: GLANCE, description: "Use a separate arrangement for this project and the projects inside." },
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
  const settings = useSettings();
  const templates = useTemplates();
  const ask = useAsk();
  const update = useUpdateProject(project.id);
  const configure = useConfigureProject(project.id);
  const enter = useEnterZone(project.id);
  const equip = useEquip(project);
  const folders = useMainFolders(project);
  const hasApprover = useHasApprover();
  const zone = zones.find(({ id }) => id === project.zoneId);
  const known = byId(projects);
  const parents = lineTo(known, project.parentId);
  // Shown as it was chosen, before the server has said that it is kept.
  const value = configure.isPending ? configure.variables.wanted : project.settings;
  const inherited = resolve(layersOf(settings, zone, parents));
  const say = (change: Saying<Settings.Settings>) => {
    configure.mutate({ shown: value, wanted: withSaid(value, change) }, { failed: SHOWN_HERE });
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
        {(templates.length > 0 || usualTemplate !== undefined) && (
          <SettingsRow
            {...PARTS.template}
            from={template === undefined ? inherited.template?.source : undefined}
            onReset={
              template === undefined
                ? undefined
                : () => {
                    say({ template: undefined });
                  }
            }
            control={
              <Select<NonNullable<Settings.Settings["template"]> | "">
                aria-label={PARTS.template.title}
                className="w-44"
                value={usualTemplate ?? ""}
                options={[
                  ...(usualTemplate === undefined ? [["", "None"] as const] : []),
                  ...templates
                    .filter((one) => isIn(one.zones, project.zoneId))
                    .map(({ id, name }) => [id, name] as const),
                ]}
                onChange={(next) => {
                  if (next !== "") {
                    say({ template: next });
                  }
                }}
              />
            }
          />
        )}
      </SettingsSection>
      <ProjectFolders {...PARTS.folders} project={project} />
      <Repositories
        own={value.repositories ?? []}
        inherited={repositoriesIn(inherited)}
        onChange={(repositories) => {
          say({ repositories });
        }}
      />
      <ProjectCredentials {...PARTS.credentials} project={project} zone={zone} parents={parents} />
    </>
  );
  const permissions = (
    <>
      {/* Below the level, which is the last of those. */}
      <RulesOfProject project={project} zone={zone} parents={parents} template={usualTemplate} />
      {hasApprover && (
        <ApproverInstructions
          value={value.approverInstructions}
          kept={project.settings.approverInstructions}
          inherited={inherited.approverInstructions}
          onTell={(approverInstructions) =>
            configure.mutateAsync({ shown: value, wanted: withSaid(value, { approverInstructions }) })
          }
        />
      )}
    </>
  );
  return (
    <>
      <Problem error={configure.error} />
      <Problem error={update.error} />
      <Problem error={enter.error} />
      <Problem error={equip.error} />
      {section === "general" && general}
      {children}
      {section === "environments" && environments}
      {section === "agents" && project.isNamed && (
        <SettingsSection title="Project" id={null}>
          <OwnGlance project={project} />
        </SettingsSection>
      )}
      <SettingsFields
        section={section}
        value={value}
        kept={project.settings}
        inherited={inherited}
        zoneId={zone?.id}
        projectIds={[...parents, project].map(({ id }) => id)}
        isKept
        onChange={(wanted) => {
          configure.mutate({ shown: value, wanted }, { failed: SHOWN_HERE });
        }}
        onSave={(wanted) => configure.mutateAsync({ shown: value, wanted })}
      />
      {section === "permissions" && permissions}
    </>
  );
}

/** Whether the blocks beside its threads are arranged for it alone, and how. */
function OwnGlance({ project }: { readonly project: Project.Project }) {
  const { arrangement, isOwn, from, change, giveUp } = useArrangement(project);
  return (
    <SettingsRow
      {...PARTS.glance}
      from={from}
      control={
        <Switch
          aria-label={`${GLANCE} of its own`}
          checked={isOwn}
          onCheckedChange={(own) => {
            if (own) {
              change(arrangement, true);
            } else {
              giveUp();
            }
          }}
        />
      }
    >
      <Fold open={isOwn}>
        <div className="max-w-80 pt-2">
          <ArrangeList project={project} isPlaceShown={false} />
        </div>
      </Fold>
    </SettingsRow>
  );
}

interface RepositoriesProps {
  readonly own: ReadonlyArray<string>;
  readonly inherited: ReadonlyArray<Settings.Said<string>>;
  readonly onChange: (own: ReadonlyArray<string>) => void;
}

function Repositories({ own, inherited, onChange }: RepositoriesProps) {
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
