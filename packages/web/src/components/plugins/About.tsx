import { Abouts } from "@loft/plugin/web/About";
import type { AboutProps } from "@loft/plugin/kit/About";
import type { AboutLook } from "@loft/plugin/web/About";
import { DialogPresence } from "@loft/ui/dialogs";
import { useState } from "react";

import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import { addedTo } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";

/** What all plugins know of a thing, each by itself: one that breaks has nothing to say. */
export function About(props: AboutProps) {
  return addedTo(usePlugins().contributed, Abouts).map(({ plugin, key, thing: look }) => (
    <PluginBoundary key={key} plugin={plugin} instead={null}>
      <OfPlugin look={look} {...props} />
    </PluginBoundary>
  ));
}

function OfPlugin({ look: { title, Things, Dialog }, links, children }: AboutProps & { readonly look: AboutLook }) {
  const [open, setOpen] = useState<string>();
  return (
    <>
      <Things links={links}>{(things) => children({ title, things, onOpen: setOpen })}</Things>
      <DialogPresence>
        {open === undefined ? undefined : (
          <Dialog
            id={open}
            onClose={() => {
              setOpen(undefined);
            }}
          />
        )}
      </DialogPresence>
    </>
  );
}
