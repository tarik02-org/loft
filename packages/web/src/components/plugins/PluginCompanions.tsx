import type { Project } from "@loft/domain/Project";
import { Blocks } from "@loft/plugin/web/Blocks";

import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import { addedAt } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";

/** What plugins have running on all pages. */
export const AppCompanions = () =>
  addedAt(usePlugins().contributed, Blocks, "app.open").map(({ plugin, key, thing }) => (
    <PluginBoundary key={key} plugin={plugin} instead={null}>
      <thing.body />
    </PluginBoundary>
  ));

/** What plugins have running beside the tabs of a project. */
export const PluginCompanions = ({ project }: { readonly project: Project }) =>
  addedAt(usePlugins().contributed, Blocks, "project.open").map(({ plugin, key, thing }) => (
    <PluginBoundary key={key} plugin={plugin} instead={null}>
      <thing.body project={project} />
    </PluginBoundary>
  ));
