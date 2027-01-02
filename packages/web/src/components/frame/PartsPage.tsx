import { ShownThing } from "@loft/ui/ShownThing";
import { useSearch } from "@tanstack/react-router";

import { AppPage } from "@loft/ui/AppPage";
import { PageParts } from "#/components/frame/PageParts.tsx";
import type { Page } from "#/components/settings/pages.ts";

/** A page of the app with the same parts that pages of the settings have. It shows the row that its address names. */
export function PartsPage({ page }: { readonly page: Page }) {
  const { settings, row } = useSearch({ from: "__root__" });
  // While settings are open over it, the row is one of theirs.
  const wanted = settings === undefined ? row : undefined;
  return (
    <AppPage name={page.name} title={<h1 className="truncate">{page.title}</h1>}>
      <ShownThing value={{ id: wanted, visit: 0 }}>
        <PageParts page={page} />
      </ShownThing>
    </AppPage>
  );
}
