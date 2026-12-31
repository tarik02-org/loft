import { createContext, useContext } from "react";
import type { ReactNode } from "react";

export interface PluginContext<Shared> {
  readonly within: (shared: Shared) => (node: ReactNode) => ReactNode;
  readonly useShared: () => Shared;
}

/**
 * What all components of a plugin share, such as how they ask its half in the server. The app draws each of them by
 * itself, so whatever the plugin shows is wrapped: `within(shared)(<Page />)`.
 */
export const makePluginContext = <Shared extends object>(): PluginContext<Shared> => {
  const Context = createContext<Shared | undefined>(undefined);
  return {
    within: (shared: Shared) => (node: ReactNode) => <Context value={shared}>{node}</Context>,
    useShared: () => {
      const shared = useContext(Context);
      if (shared === undefined) {
        throw new Error("These components are shown only by their plugin");
      }
      return shared;
    },
  };
};
