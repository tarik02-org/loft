import { settingsFor } from "#/settings/settingsFor.ts";
import { isUsual, USUAL_ARRANGEMENT } from "@loft/domain/Glance";
import type { Arrangement } from "@loft/domain/Glance";
import type { Project } from "@loft/domain/Project";
import { byId, lineTo } from "@loft/domain/projectTree";
import type { Settings, Source } from "@loft/domain/Settings";

import { useConfigured } from "#/queries/together.ts";
import { useGlanceOnItsWay, useSaveGlance } from "#/queries/settings.ts";

interface Arranging {
  readonly arrangement: Arrangement;
  /** The project as a person speaks of it: a thread may have one for itself, without a name, inside of that. */
  readonly home: Project | undefined;
  /** Whether that has one of its own. */
  readonly isOwn: boolean;
  /** The project it came from, or a preset which stays as it is. */
  readonly from: Source | undefined;
  /** Changes it where it is from, or only at home. */
  readonly change: (next: Arrangement, isOnlyHere?: boolean) => void;
  /** Takes that of its home away, so that the one from above counts. */
  readonly giveUp: () => void;
}

const FAILED = "Couldn't save the arrangement";

/** How the blocks are arranged in a project, or everywhere. */
export function useArrangement(project: Project | undefined): Arranging {
  const lists = useConfigured();
  const onItsWay = useGlanceOnItsWay();
  const { mutate } = useSaveGlance();
  const settled = <Of extends { readonly settings: Settings }>(of: Of, place: string | undefined): Of => {
    const last = onItsWay.findLast((one) => one.place === place);
    return last === undefined ? of : { ...of, settings: { ...of.settings, glance: last.glance } };
  };
  const { settings } = settled({ settings: lists.settings }, undefined);
  const projects = lists.projects.map((one) => settled(one, one.id));
  const said = settingsFor({ ...lists, settings, projects }, project ?? { parentId: null }).glance;
  const home =
    project &&
    lineTo(byId(projects), project.id).findLast(({ isNamed, settings: own }) => isNamed || own.glance !== undefined);
  const isOwn = home !== undefined && said?.source.id === home.id;
  const from = !isOwn && (said?.source.kind === "project" || said?.source.kind === "preset") ? said.source : undefined;
  // What a zone says is for more than one can see from here, so it is left as it is.
  const isFixed = said?.source.kind === "zone" || said?.source.kind === "preset";
  return {
    arrangement: said?.value ?? USUAL_ARRANGEMENT,
    home,
    isOwn,
    from,
    change: (glance, isOnlyHere = false) => {
      if (said?.source.enforced) {
        return;
      }
      const place =
        project !== undefined && (isOnlyHere || isOwn || isFixed)
          ? (home ?? project).id
          : projects.find(({ id }) => from?.kind === "project" && id === from.id)?.id;
      mutate({ place, glance: place === undefined && isUsual(glance) ? undefined : glance }, { failed: FAILED });
    },
    giveUp: () => {
      if (home !== undefined && !said?.source.enforced) {
        mutate({ place: home.id, glance: undefined }, { failed: FAILED });
      }
    },
  };
}
