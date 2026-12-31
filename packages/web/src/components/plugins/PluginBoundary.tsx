import type { PluginId } from "@loft/domain/Plugin";
import { StoppedContext } from "@loft/plugin/host/runtime";
import { Boundary, PartBoundary } from "@loft/ui/Boundary";
import type { ReactNode } from "react";

import { untilStopped } from "#/plugins/plugins.ts";

interface OfPluginProps {
  readonly plugin: PluginId;
  readonly children: ReactNode;
}

/** What a person starts in these components goes on when they leave, and ends with the plugin. */
export const OfPlugin = ({ plugin, children }: OfPluginProps) => (
  <StoppedContext value={untilStopped(plugin)}>{children}</StoppedContext>
);

interface PluginBoundaryProps extends OfPluginProps {
  /** Shown instead of what went wrong, where there is no room to say it. */
  readonly instead?: ReactNode;
}

/** Keeps what breaks in a plugin's part of the page from breaking the rest. */
export const PluginBoundary = ({ plugin, instead, children }: PluginBoundaryProps) =>
  instead === undefined ? (
    <PartBoundary plugin={plugin} says={`The plugin ${plugin} stopped working`}>
      <OfPlugin plugin={plugin}>{children}</OfPlugin>
    </PartBoundary>
  ) : (
    <Boundary plugin={plugin} instead={() => instead}>
      <OfPlugin plugin={plugin}>{children}</OfPlugin>
    </Boundary>
  );
