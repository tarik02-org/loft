import { withSaid } from "@loft/domain/SettingsChange";
import { ComesUp, PanelArea } from "@loft/domain/Panels";
import type { Panel, Panels as PanelSettings } from "@loft/domain/Panels";
import { settingsParts } from "@loft/domain/SettingsPart";
import { Problem } from "@loft/ui/notes";
import { Select } from "@loft/ui/select";
import {
  Override,
  fromOrReset,
  OpenSource,
  SectionSource,
  SettingsRow,
  SettingsSection,
} from "@loft/ui/settingsLayout";
import { Switch } from "@loft/ui/switch";
import { cn } from "@loft/ui/utils";
import { PanelsTopLeftIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useStoredSettings, usePlaceSettings } from "#/components/settings/place.tsx";
import { useOpenSource } from "#/components/settings/useOpenSource.ts";
import { thingsOf } from "#/components/frame/page.ts";
import type { OwnPage } from "#/components/frame/page.ts";
import { USUAL_PANELS, canChooseArea, comesUpAs, kindAs, withPanel } from "@loft/client/tabs/panelSettings";
import { knownKinds } from "#/dock/tabKinds.ts";
import type { KnownKind } from "#/dock/tabKinds.ts";
import { usePlugins } from "#/plugins/plugins.ts";

const PARTS = settingsParts({
  offered: {
    title: "Open automatically",
    description: "Show what an agent opens or uses without a click.",
    words: "proactive automatic agent pop up quiet",
  },
  kinds: { title: "Each panel", words: "where opens in main side bottom maximized full tabs" },
});

const AREAS: Readonly<Record<PanelArea, string>> = { main: "Main", side: "Side", bottom: "Bottom" };
const WAYS: Readonly<Record<ComesUp, string>> = { off: "Off", behind: "Behind", front: "In front" };

/** The columns, which the heading and all rows share. */
const COLUMNS = {
  comesUp: { title: "Automatically", className: "w-28" },
  area: { title: "Opens in", className: "w-28" },
  isMaximized: { title: "Maximized", className: "w-18" },
} as const;

/** On a phone the heading is too far from what it is of, so each says it itself. */
const Cell = ({ of, children }: { readonly of: keyof typeof COLUMNS; readonly children: ReactNode }) => (
  <div className={cn("flex flex-col items-start gap-1 empty:max-sm:hidden", COLUMNS[of].className)}>
    {children !== false && (
      <>
        <span aria-hidden className="text-2xs text-muted-foreground sm:hidden">
          {COLUMNS[of].title}
        </span>
        <div className="flex h-8.5 w-full items-center sm:h-7.5">{children}</div>
      </>
    )}
  </div>
);

const Heading = () => (
  <div aria-hidden className="flex justify-end gap-2 px-4 py-2 text-xs text-muted-foreground max-sm:hidden">
    {Object.values(COLUMNS).map(({ title, className }) => (
      <span key={title} className={className}>
        {title}
      </span>
    ))}
  </div>
);

/** What nobody has changed is quieter. */
const lookOf = (said: string | undefined) => cn("w-full", said === undefined && "text-muted-foreground");

interface KindRowProps {
  readonly known: KnownKind;
  readonly isOwn: boolean;
  readonly panels: PanelSettings;
  readonly onSay: (change: Panel | undefined) => void;
}

function KindRow({ known: { title, icon, kind }, isOwn, panels, onSay }: KindRowProps) {
  const said = panels.kinds?.[kind.name];
  const { area, isMaximized } = kindAs(kind, panels);
  const way = comesUpAs(kind, panels);
  return (
    <SettingsRow
      id={kind.name}
      icon={icon}
      title={title}
      words={`${PARTS.kinds.words} ${AREAS[area]} ${kind.isOffered ? WAYS[way] : ""}`}
      onReset={
        !isOwn || said === undefined
          ? undefined
          : () => {
              onSay(undefined);
            }
      }
      control={
        <>
          <Cell of="comesUp">
            {kind.isOffered && (
              <Select
                aria-label={`${title} automatically`}
                className={lookOf(said?.comesUp)}
                options={ComesUp.literals.map((one) => [one, WAYS[one]] as const)}
                value={way}
                disabled={panels.isQuiet === true}
                onChange={(comesUp) => {
                  onSay({ comesUp });
                }}
              />
            )}
          </Cell>
          <Cell of="area">
            {canChooseArea(kind) ? (
              <Select
                aria-label={`${title} open in`}
                className={lookOf(said?.area)}
                options={PanelArea.literals.map((one) => [one, AREAS[one]] as const)}
                value={area}
                onChange={(next) => {
                  onSay({ area: next });
                }}
              />
            ) : (
              <span className="px-2.5 text-sm text-muted-foreground">{AREAS[area]}</span>
            )}
          </Cell>
          <Cell of="isMaximized">
            <Switch
              aria-label={`${title} maximized`}
              checked={isMaximized}
              onCheckedChange={(next) => {
                onSay({ isMaximized: next });
              }}
            />
          </Cell>
        </>
      }
    />
  );
}

/** Where the tabs of each kind open, and which of them without being pressed: `docs/internals/interface.md`. */
function Panels() {
  const { settings, inherited, change, problem } = usePlaceSettings();
  const stored = useStoredSettings();
  const openSource = useOpenSource("panels");
  const reset = () => change(withSaid(settings, { panels: undefined }));
  const { contributed } = usePlugins();
  const panels = settings.panels ?? inherited.panels?.value ?? USUAL_PANELS;
  const say = (next: PanelSettings) => {
    change({ ...settings, panels: next });
  };
  const { isQuiet, ...loud } = panels;
  return (
    <>
      <Problem error={problem} />
      <OpenSource value={openSource}>
        <SettingsSection
          id={null}
          title="Panels"
          action={<SectionSource title="Panels" {...fromOrReset(settings.panels, inherited.panels?.source, reset)} />}
        >
          <SettingsRow
            source={inherited.panels?.source}
            {...PARTS.offered}
            isChanged={stored.panels !== undefined}
            control={
              <Switch
                aria-label={PARTS.offered.title}
                checked={isQuiet !== true}
                onCheckedChange={(isOn) => {
                  say(isOn ? loud : { ...panels, isQuiet: true });
                }}
              />
            }
          />
        </SettingsSection>
      </OpenSource>
      <Override from={inherited.panels?.source}>
        <SettingsSection
          {...PARTS.kinds}
          more={
            <>
              <p>If you move a kind of panel in a project, it keeps opening there until you close that group.</p>
              <p>
                If you restore a maximized panel, it stays restored in that project until you maximize it again. “Tidy
                up the panels” resets both.
              </p>
              <p>
                A panel that opens behind has a dot until you look at it. One that opens in front never covers the panel
                you are using.
              </p>
            </>
          }
        >
          <Heading />
          {knownKinds(contributed).map((known) => (
            <KindRow
              key={known.kind.name}
              known={known}
              isOwn={settings.panels !== undefined}
              panels={panels}
              onSay={(said) => {
                say(withPanel(panels, known.kind, said));
              }}
            />
          ))}
        </SettingsSection>
      </Override>
    </>
  );
}

export const panelsPage: OwnPage = {
  name: "panels",
  isByPlace: true,
  title: "Panels",
  icon: PanelsTopLeftIcon,
  words: "tabs layout workspace dock maximize",
  parts: Object.values(PARTS),
  Things: thingsOf(usePlugins, ({ contributed }) =>
    knownKinds(contributed).map(({ title, kind }) => ({
      key: kind.name,
      title,
      detail: PARTS.kinds.title,
      words: PARTS.kinds.words ?? "",
    })),
  ),
  body: Panels,
};
