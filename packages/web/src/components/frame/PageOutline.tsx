import { ListOutline } from "@loft/ui/Outline";

import { DockOutline } from "#/components/dock/DockOutline.tsx";
import { kindOf, placeNow } from "#/start/plan.ts";

/** What stands in the place of a page while its code is still on the way. */
export function PageOutline() {
  const { path, isPhone } = placeNow();
  return kindOf(path, isPhone) === "thread" ? (
    <DockOutline />
  ) : (
    <ListOutline className="mx-auto w-full max-w-3xl px-6 pt-16 max-md:px-3.5" />
  );
}
