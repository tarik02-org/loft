import { useProjectOf } from "@loft/client/answering/useProjectOf";
import { calledServer } from "@loft/client/connection/serverTitles";
import { usePluginInfos } from "@loft/client/plugins/plugins";
import { useLevels, useMcpServers, usePolicies, useProjects } from "@loft/client/queries/lists";
import { ruleBehind } from "@loft/client/requests/ruleBehind";
import { keyOfThing } from "@loft/client/settings/lines";
import { showHidden } from "@loft/domain/hiddenText";
import { policyOfProject } from "@loft/domain/projectRules";
import type { LeaveAsk, Request } from "@loft/domain/Request";
import { Button } from "@loft/ui/button";
import { unheard } from "@loft/utils/answering";
import { SettingsIcon } from "lucide-react";

import { useOpenProjectSettings, useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { useAsk } from "#/components/projects/ProjectDialogs.tsx";

interface Way {
  readonly label: string;
  readonly go: () => void;
}

/** Where the rule is set that has this asked; nowhere if none can change it. */
function useWay(request: Request, asked: LeaveAsk["asked"]): Way | undefined {
  const policies = usePolicies();
  const rule = ruleBehind(asked, { levels: useLevels(), policies });
  const project = useProjectOf(request);
  const projects = useProjects();
  const servers = useMcpServers();
  const plugins = usePluginInfos() ?? [];
  const openSettings = useOpenSettings();
  const openProject = useOpenProjectSettings();
  const ask = useAsk();

  if (rule === undefined) {
    return undefined;
  }

  switch (rule._tag) {
    case "Level":
      return {
        label: `Open level “${rule.level.name}”`,
        go: () => openSettings("permissions", rule.level.id),
      };
    case "Policy": {
      const { policy, line } = rule;
      const [only, ...more] = policy.holds;
      const label = `Open policy “${policy.name}”`;
      const own = projects.find(({ id }) => only?._tag === "Project" && id === only.projectId);
      // The page of a project has only the one that is its own.
      if (own !== undefined && policyOfProject(policies, own)?.id === policy.id) {
        return { label, go: () => unheard(openProject(own.id, "permissions", keyOfThing(line.thing))) };
      }
      const zoneId = only?._tag === "Zone" && more.length === 0 ? only.zoneId : undefined;
      return { label, go: () => openSettings("permissions", policy.id, zoneId) };
    }
    case "Tools": {
      const { set } = rule;
      if (servers.some(({ name }) => name === set)) {
        return { label: `Open MCP server “${calledServer(set)}”`, go: () => openSettings("mcp", set) };
      }
      const plugin = plugins.find(({ tools }) => tools.some((one) => one.set === set));
      return plugin && { label: `Open plugin “${plugin.name}”`, go: () => openSettings("plugins", plugin.id) };
    }
    case "None":
      return (
        project && {
          label: "Add a rule for this…",
          go: () => ask({ kind: "rule", project, things: rule.things }),
        }
      );
  }
}

/** Leads from a request to the setting that has it asked. It answers nothing. */
export function RuleButton({ request, ask }: { readonly request: Request; readonly ask: LeaveAsk }) {
  const way = useWay(request, ask.asked);
  if (way === undefined) {
    return null;
  }
  const label = showHidden(way.label);
  return (
    <Button
      type="button"
      size="icon-xs"
      variant="ghost-muted"
      className="-my-1 -me-1.5"
      aria-label={label}
      title={label}
      onClick={way.go}
    >
      <SettingsIcon />
    </Button>
  );
}
