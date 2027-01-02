import { State } from "@loft/ui/notes";
import { useFormDrafts } from "@loft/plugin/kit/FormDraft";
import { Things } from "@loft/ui/Things";
import { Link } from "@tanstack/react-router";
import { LayoutTemplateIcon } from "lucide-react";

import { useEnvironmentProviders, useTemplates, useZones } from "@loft/client/queries/lists";
import { useRemoveTemplate } from "@loft/client/queries/machines";
import type { OwnPage } from "#/components/frame/page.ts";
import { partKey, thingsOf } from "#/components/frame/page.ts";
import { useServerKinds } from "#/components/environments/EnvironmentServers.tsx";
import { TemplateDialog } from "#/components/environments/TemplateDialog.tsx";
import { describeSpec } from "@loft/client/equipment/machines";
import { isShownIn } from "@loft/client/projects/zoneOfPlace";
import { useShownZone } from "@loft/client/finding/shownZone";
import { zonesInRow } from "@loft/domain/Zones";

/** What Loft makes environments from. */
function Templates() {
  const environmentProviders = useEnvironmentProviders();
  const templates = useTemplates();
  const kinds = useServerKinds();
  const zones = useZones();
  const zone = useShownZone();
  const remove = useRemoveTemplate();
  const drafts = useFormDrafts("template", ({ name = "", image }) => ({ title: name, detail: image }));
  return (
    <Things
      compact
      id={null}
      title="Templates"
      description="What Loft makes sandboxes from."
      learnMore="Agents ask before they create a sandbox, unless a rule says otherwise."
      empty={
        environmentProviders.length === 0 && kinds.length > 0 ? (
          <>
            No templates yet. First add a{" "}
            <Link
              to="/environments"
              search={{ settings: undefined, row: partKey("environment-providers") }}
              className="text-foreground underline underline-offset-4"
            >
              sandbox provider
            </Link>
            .
          </>
        ) : (
          "No templates yet."
        )
      }
      things={templates.filter((one) => isShownIn(zone, one.zones))}
      keyOf={({ id }) => id}
      nameOf={({ name }) => name}
      iconOf={() => LayoutTemplateIcon}
      detail={(template) =>
        [
          describeSpec(template),
          ...(template.follows === undefined ? [] : [`Follows ${template.follows}`]),
          ...environmentProviders.filter(({ id }) => id === template.provider).map(({ name }) => name),
          ...zonesInRow(template.zones, zones),
        ].join(" · ")
      }
      state={({ provider }) => {
        const server = environmentProviders.find(({ id }) => id === provider);
        return server === undefined ? (
          <State tone="warning">Server unavailable</State>
        ) : (
          server.isOff === true && <State tone="quiet">Server turned off</State>
        );
      }}
      warning={() => "Existing sandboxes stay as they are."}
      dialog={(template, onClose) => <TemplateDialog template={template} onClose={onClose} />}
      drafts={{ all: drafts, dialog: (draftId, onClose) => <TemplateDialog draftId={draftId} onClose={onClose} /> }}
      onRemove={({ id }) => remove.mutateAsync(id)}
    />
  );
}

export const templatesPage: OwnPage = {
  name: "templates",
  title: "Templates",
  icon: LayoutTemplateIcon,
  words: "image docker container cpu memory setup script environment",
  Things: thingsOf(useTemplates, (templates) =>
    templates.map(({ id, name, image }) => ({ key: id, title: name, words: image })),
  ),
  body: Templates,
};
