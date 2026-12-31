import { Suspense, useEffect } from "react";
import { useStore } from "zustand";

import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import { keeping } from "#/plugins/keeping.ts";
import { tabOf, usePlugins } from "#/plugins/plugins.ts";

/** What tabs of plugins have going on while nobody looks at them, whatever page is open. */
export function KeptTabs() {
  const all = useStore(keeping.store);
  const { contributed } = usePlugins();
  useEffect(() => {
    for (const { key, address } of all) {
      // Its plugin does not run any more.
      if (tabOf(contributed, address) === undefined) {
        keeping.end(key);
      }
    }
  }, [all, contributed]);
  // Whoever signs in next begins with none.
  useEffect(
    () => () => {
      for (const { key } of keeping.store.getState()) {
        keeping.end(key);
      }
    },
    [],
  );
  return (
    <div hidden inert>
      {all.map(({ key, address, awaySince }) => (
        <PluginBoundary key={key} plugin={address.plugin} instead={null}>
          <Suspense>
            {tabOf(contributed, address)?.keep(address.params, {
              isLookedAt: awaySince === undefined,
              onEnd: () => {
                keeping.end(key);
              },
            })}
          </Suspense>
        </PluginBoundary>
      ))}
    </div>
  );
}
