import { useSecrets } from "@loft/client/queries/credentials";
import { useEnvironments, usePolicies, useProjects, useTemplates, useThreads } from "@loft/client/queries/lists";
import { useSayRules } from "@loft/client/queries/policies";
import { keyOfThing, thingInWords } from "@loft/client/settings/lines";
import { likelyIn, rulesAround } from "@loft/client/settings/ofProject";
import { showHidden } from "@loft/domain/hiddenText";
import type { Template } from "@loft/domain/Template";
import type { Line, Thing } from "@loft/domain/Permission";
import type { Project } from "@loft/domain/Project";
import { policyOfProject } from "@loft/domain/projectRules";
import { insideOf } from "@loft/domain/projectTree";
import { settingsParts } from "@loft/domain/SettingsPart";
import type { Zone } from "@loft/domain/Zone";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { Button } from "@loft/ui/button";
import { Empty, Problem } from "@loft/ui/notes";
import { SettingsRow, SettingsSection, sourceName } from "@loft/ui/settingsLayout";

import { AddLine, LineControls, LinesShown } from "#/components/permissions/Lines.tsx";
import { useNamedThings } from "#/components/permissions/useNamedThings.ts";
import { useToolSets } from "#/components/permissions/useToolSets.ts";

const { rules: PART } = settingsParts({
  rules: { title: "Rules", words: "policy policies permissions allow deny never ask" },
});

interface RulesOfProjectProps {
  readonly project: Project;
  readonly zone: Zone | undefined;
  /** Those that it is inside of, from the top. */
  readonly parents: ReadonlyArray<Project>;
  /** What its sandboxes are made from, unless an agent chooses. */
  readonly template: Template["id"] | undefined;
}

/** What agents may do in a project and in all inside. Each change is kept at once. */
export function RulesOfProject({ project, zone, parents, template }: RulesOfProjectProps) {
  const policies = usePolicies();
  const sets = useToolSets(false);
  const say = useSayRules(project);
  const likely = useLikelyIn(project, template);
  // Shown as it was chosen, before the server has said that it is kept.
  const lines = say.isPending ? say.variables : (policyOfProject(policies, project)?.lines ?? []);
  const named = useNamedThings(lines.map(({ thing }) => thing));
  const around = rulesAround(policies, project, zone, parents);
  const change = (wanted: ReadonlyArray<Line>) => {
    say.mutate(wanted, { failed: SHOWN_HERE });
  };
  return (
    <>
      <SettingsSection
        {...PART}
        {...(around.length === 0
          ? {}
          : {
              description: `Added to those from ${around.map(({ source }) => sourceName(source)).join(" and ")}.`,
              more: around.map(({ source, lines: those }) => (
                <div key={`${source.kind} ${source.id}`} className="grid gap-2">
                  <p className="font-medium">{sourceName(source)}</p>
                  <LinesShown lines={those} />
                </div>
              )),
              moreLabel: "Show them",
            })}
        action={
          <AddLine
            button={<Button size="xs" variant="outline" />}
            align="end"
            spokenOf={lines.map(({ thing }) => thing)}
            likely={likely}
            onPick={(thing) => {
              change([...lines, { thing, word: "allow" }]);
            }}
          />
        }
      >
        {lines.length === 0 && <Empty>No rules yet.</Empty>}
        {lines.map((line, index) => {
          const { what, kind } = thingInWords(named[index] ?? line.thing, sets);
          return (
            <SettingsRow
              key={keyOfThing(line.thing)}
              id={keyOfThing(line.thing)}
              title={showHidden(what)}
              description={kind}
              control={
                <LineControls
                  line={line}
                  what={what}
                  onSay={(word) => {
                    change(lines.with(index, { ...line, word }));
                  }}
                  onRemove={() => {
                    change(lines.toSpliced(index, 1));
                  }}
                />
              }
            />
          );
        })}
      </SettingsSection>
      <Problem error={say.error} />
    </>
  );
}

/** Known before the list is opened, so that nothing moves in it then. */
function useLikelyIn(project: Project, template: Template["id"] | undefined): ReadonlyArray<Thing> {
  const projects = useProjects();
  const threads = useThreads();
  const environments = useEnvironments();
  const templates = useTemplates();
  const { data } = useSecrets();
  const all = [project, ...insideOf(projects, project.id)];
  const ids = new Set(all.map(({ id }) => id));
  return likelyIn({
    threads: threads.filter(({ projectId }) => ids.has(projectId)),
    environmentIds: all.flatMap(({ environmentIds }) => environmentIds),
    template,
    environments,
    templates,
    secrets: data?.secrets ?? [],
  });
}
