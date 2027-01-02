import { isSandbox } from "@loft/client/equipment/sandboxes";
import { useEnvironments } from "@loft/client/queries/lists";
import type { PluginId } from "@loft/domain/Plugin";

import { sandboxesPage } from "#/components/environments/Sandboxes.tsx";
import { PageOutline } from "#/components/frame/PageOutline.tsx";
import { PartsPage } from "#/components/frame/PartsPage.tsx";
import { alone, environments, pageOf, pagesOfPlugins } from "#/components/settings/pages.ts";
import { skillsPage } from "#/components/skills/Skills.tsx";
import { Navigate, useSearch } from "@tanstack/react-router";
import { useArePluginsHere, usePlugins } from "#/plugins/plugins.ts";

export function EnvironmentsPage() {
  const { contributed } = usePlugins();
  const { row } = useSearch({ from: "__root__" });
  // Who leads to a sandbox may know only that it is an environment.
  const isElsewhere = useEnvironments().some((one) => one.id === row && isSandbox(one));
  return isElsewhere ? (
    <Navigate replace to="/sandboxes" search={(search) => search} />
  ) : (
    <PartsPage page={environments(contributed)} />
  );
}

const SANDBOXES = pageOf(alone(sandboxesPage));
export const SandboxesPage = () => <PartsPage page={SANDBOXES} />;

const SKILLS = pageOf(alone(skillsPage));
export const SkillsPage = () => <PartsPage page={SKILLS} />;

/** What a plugin has as a page of the app. */
export function PluginPage({ plugin }: { readonly plugin: PluginId }) {
  const page = pagesOfPlugins(usePlugins().contributed).find(({ name }) => name === plugin);
  const areHere = useArePluginsHere();
  return page !== undefined ? (
    <PartsPage key={plugin} page={page} />
  ) : areHere ? (
    <p className="m-auto p-8 text-center text-sm text-muted-foreground">
      This is from the plugin {plugin}, which isn't running.
    </p>
  ) : (
    <PageOutline />
  );
}
