import { GLANCE } from "@loft/domain/Glance";
import { settingsParts } from "@loft/domain/SettingsPart";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { PALETTE_RANGES, ROLES, SHAPE_RANGES } from "@loft/domain/Theme";
import type { Appearance as State, Look, Mode, Palette, ThreadLook } from "@loft/domain/Theme";
import { Choice } from "@loft/ui/Choice";
import { ColorField } from "@loft/ui/ColorField";
import { Fold } from "@loft/ui/Fold";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { ShownThing } from "@loft/ui/ShownThing";
import { useMode } from "@loft/ui/appearance";
import { Button } from "@loft/ui/button";
import { Note, Problem } from "@loft/ui/notes";
import { saidOnPage } from "@loft/ui/saidOnPage";
import { Select } from "@loft/ui/select";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { useIsSearched } from "@loft/ui/settingsSearch";
import { Switch } from "@loft/ui/switch";
import { onTitleBar } from "@loft/ui/titleBar";
import { capitalize } from "effect/String";
import { PaletteIcon } from "lucide-react";
import { useContext, useId, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";

import { appearance, useAppearance } from "#/appearance/appearance.ts";
import { closesLeft } from "#/appearance/worn.ts";
import { builtIn } from "@loft/client/appearance/builtInThemes";
import { accentFor, readingsOf, wordsOf } from "@loft/ui/themeProperties";
import type { Readings } from "@loft/ui/themeProperties";
import { themeOf } from "@loft/client/appearance/themes";
import type { NamedTheme } from "@loft/client/appearance/themes";
import type { OwnPage } from "#/components/frame/page.ts";
import { ArrangeList } from "#/components/glance/ArrangeList.tsx";
import { ThreadPicture } from "#/components/settings/appearance/ThreadPicture.tsx";
import type { Moment } from "#/components/settings/appearance/ThreadPicture.tsx";
import { ThemeList, themesOf } from "#/components/settings/appearance/ThemeList.tsx";
import { FontControl, Hard, NumberControl, Value } from "@loft/ui/values";

const PARTS = settingsParts({
  mode: { title: "Mode", words: "dark light night day system" },
  theme: { title: "Theme", words: "colors skin style" },
  motion: { title: "Motion", words: "animation reduce smooth transitions" },
  closeButtons: {
    title: "Close buttons",
    words: "left right side x tabs dialogs windows mac in place of the tab's icon",
  },
  threads: { title: "Threads", words: "conversation messages timeline" },
  toolCalls: { title: "Tool calls", words: "commands steps work fold expand group each" },
  thinking: { title: "Thinking", words: "thoughts reasoning hide show" },
  answers: { title: "Answers", words: "streaming live words whole at once writing" },
  workLine: { title: "Time worked", words: "working worked for line duration above below hide steps" },
  questions: { title: "Questions", words: "ask agent tabs list layout one at a time all at once" },
  answeredQuestions: { title: "Answered questions", words: "ask agent answers message quote row line fold" },
  values: { title: "Colors, fonts and sizes", words: "customize change theme" },
  accent: { title: "Accent", words: "color primary highlight" },
  font: { title: "Font", words: "typeface letters family" },
  size: { title: "Size", words: "zoom scale font size bigger smaller" },
  density: { title: "Density", words: "spacing compact roomy distances rows" },
  text: { title: "Text", words: "font size monospace mono line height weight code font messages" },
  space: { title: "Widths and corners", words: "radius rounded column width sidebar" },
  colors: {
    title: "Colors",
    words: "background contrast lines borders cards sidebar text links good warning danger info success error hue tint",
  },
  code: { title: "Code", words: "syntax highlight diff" },
  terminal: { title: "Terminal", words: "ansi console palette colors" },
  glance: { title: GLANCE, words: "thread details card blocks order hide show arrange move" },
  themes: { title: "Themes", words: "import export json duplicate rename share" },
});

/** Below "Close buttons", which the search finds in its place: it is there only while things are closed on the left. */
const { closeOnIcon: ON_ICON } = settingsParts({
  closeOnIcon: { title: "Replace the tab's icon", words: "close button x tabs left mac narrow" },
});

const MODES = { system: "System", light: "Light", dark: "Dark" } as const;
const BY_DAY_AND_NIGHT = (["light", "dark"] as const).map((id) => ({ id, name: MODES[id] }));
const MODE_OPTIONS = [{ id: "system", name: MODES.system }, ...BY_DAY_AND_NIGHT] as const;
const MOTIONS = [
  { id: "system", name: "System" },
  { id: "on", name: "On" },
  { id: "off", name: "Off" },
] as const;

const CLOSE_BUTTONS = [
  { id: "system", name: "System" },
  { id: "left", name: "Left" },
  { id: "right", name: "Right" },
] as const;

const TOOL_CALLS = [
  { id: "folded", name: "Folded" },
  { id: "each", name: "All shown" },
] as const;
const THINKING = [
  { id: "shown", name: "Shown" },
  { id: "hidden", name: "Hidden" },
] as const;
const ANSWERS = [
  { id: "written", name: "As it is written" },
  { id: "whole", name: "Whole" },
] as const;

const WORK_LINES = [
  { id: "above", name: "Above" },
  { id: "below", name: "Below" },
  { id: "hidden", name: "Hidden" },
] as const;

const QUESTIONS = [
  { id: "tabs", name: "One at a time" },
  { id: "list", name: "All at once" },
] as const;

const ANSWERED_QUESTIONS = [
  { id: "message", name: "As your message" },
  { id: "row", name: "As a row" },
] as const;

const showsApp = saidOnPage("data-shows-app");

/** How the app looks, changed as one looks at it. */
function Appearance() {
  const now = useAppearance();
  const isBehind = useSyncExternalStore(appearance.subscribe, appearance.isBehind);
  const mode = useMode();
  const isSearched = useIsSearched();
  if (now === undefined) {
    return null;
  }
  return (
    <>
      <Problem
        error={isBehind ? { message: "Not saved yet: Loft's server isn't responding. Loft keeps trying." } : null}
      />
      <Worn now={now} />
      <Threads look={now.chosen} />
      <Values now={now} mode={mode} />
      {!isSearched && <span ref={showsApp} hidden data-shows-app="" />}
      <ThemeList part={PARTS.themes} now={now} />
    </>
  );
}

/** Which theme is on, and when. */
function Worn({ now }: { readonly now: State }) {
  const { mode, motion, closeButtons, closeOnIcon, light, dark } = now.chosen;
  // The window of an installed app tells where its own buttons are, and that can change.
  const isClosedLeft = useSyncExternalStore(onTitleBar, () => closesLeft(closeButtons));
  const apartId = useId();
  /** Whether somebody wants to choose another one for the dark, and has not yet. */
  const [isParting, setIsParting] = useState(false);
  const isApart = isParting || light !== dark;
  const shown = useMode();
  const options = themesOf(now).map(({ id, name }) => [id, name] as const);
  const one = shown === "dark" ? dark : light;
  return (
    <SettingsSection id={null} title="Appearance">
      <SettingsRow
        {...PARTS.mode}
        control={
          <Choice
            label="Mode"
            size="sm"
            options={MODE_OPTIONS}
            value={mode}
            onChange={(next) => {
              appearance.choose({ mode: next });
            }}
          />
        }
      />
      <SettingsRow
        {...PARTS.theme}
        control={
          isApart ? undefined : (
            <Select
              aria-label="Theme"
              className="h-8 w-48"
              value={one}
              options={options}
              onChange={(next) => {
                appearance.choose({ light: next, dark: next });
              }}
            />
          )
        }
      >
        <div className="grid gap-2 pt-1">
          <label
            className="flex w-fit cursor-pointer items-center gap-2 text-xs text-muted-foreground"
            htmlFor={apartId}
          >
            <Switch
              id={apartId}
              size="sm"
              checked={isApart}
              onCheckedChange={(apart) => {
                setIsParting(apart);
                if (!apart) {
                  appearance.choose({ light: one, dark: one });
                }
              }}
            />
            Different theme for dark mode
          </label>
          <Fold open={isApart}>
            <div className="flex flex-wrap gap-x-6 gap-y-2 pb-1">
              {(["light", "dark"] as const).map((when) => (
                <span key={when} className="flex items-center gap-2 text-sm">
                  {MODES[when]}
                  <Select
                    aria-label={`Theme when it is ${when}`}
                    className="h-8 w-48"
                    value={now.chosen[when]}
                    options={options}
                    onChange={(next) => {
                      appearance.choose({ [when]: next });
                    }}
                  />
                </span>
              ))}
            </div>
          </Fold>
        </div>
      </SettingsRow>
      <SettingsRow
        {...PARTS.motion}
        control={
          <Choice
            label="Motion"
            size="sm"
            options={MOTIONS}
            value={motion}
            onChange={(next) => {
              appearance.choose({ motion: next });
            }}
          />
        }
      />
      <SettingsRow
        {...PARTS.closeButtons}
        control={
          <Choice
            label="Close buttons"
            size="sm"
            options={CLOSE_BUTTONS}
            value={closeButtons}
            onChange={(next) => {
              appearance.choose({ closeButtons: next });
            }}
          />
        }
      />
      {isClosedLeft && (
        <SettingsRow
          {...ON_ICON}
          control={
            <Switch
              aria-label={ON_ICON.title}
              checked={closeOnIcon}
              onCheckedChange={(next) => {
                appearance.choose({ closeOnIcon: next });
              }}
            />
          }
        />
      )}
      <Group part={PARTS.glance}>
        <div className="max-w-80">
          <ArrangeList />
        </div>
      </Group>
    </SettingsSection>
  );
}

/** How much of a thread is there, with a picture of the moment that the last choice is about. */
function Threads({ look }: { readonly look: ThreadLook }) {
  const [moment, setMoment] = useState<Moment>("done");
  const isSearched = useIsSearched();
  const choose = (at: Moment, part: Partial<ThreadLook>) => {
    setMoment(at);
    appearance.choose(part);
  };
  return (
    <SettingsSection {...PARTS.threads}>
      {!isSearched && <ThreadPicture key={moment} look={look} moment={moment} />}
      <SettingsRow
        {...PARTS.toolCalls}
        control={
          <Choice
            label="Tool calls"
            size="sm"
            options={TOOL_CALLS}
            value={look.toolCalls}
            onChange={(toolCalls) => {
              choose("done", { toolCalls });
            }}
          />
        }
      />
      <SettingsRow
        {...PARTS.thinking}
        control={
          <Choice
            label="Thinking"
            size="sm"
            options={THINKING}
            value={look.thinking}
            onChange={(thinking) => {
              choose("thinking", { thinking });
            }}
          />
        }
      />
      <SettingsRow
        {...PARTS.answers}
        control={
          <Choice
            label="Answers"
            size="sm"
            options={ANSWERS}
            value={look.answers}
            onChange={(answers) => {
              choose("writing", { answers });
            }}
          />
        }
      />
      <SettingsRow
        {...PARTS.workLine}
        control={
          <Choice
            label="Time worked"
            size="sm"
            options={WORK_LINES}
            value={look.workLine}
            onChange={(workLine) => {
              choose("done", { workLine });
            }}
          />
        }
      />
      <SettingsRow
        {...PARTS.questions}
        control={
          <Choice
            label="Questions"
            size="sm"
            options={QUESTIONS}
            value={look.questions}
            onChange={(questions) => {
              appearance.choose({ questions });
            }}
          />
        }
      />
      <SettingsRow
        {...PARTS.answeredQuestions}
        control={
          <Choice
            label="Answered questions"
            size="sm"
            options={ANSWERED_QUESTIONS}
            value={look.answeredQuestions}
            onChange={(answeredQuestions) => {
              appearance.choose({ answeredQuestions });
            }}
          />
        }
      />
    </SettingsSection>
  );
}

/** Strong enough to be seen on both grounds. */
const ACCENTS = [
  ["Green", "oklch(75% 0.15 163)"],
  ["Blue", "oklch(58% 0.15 255)"],
  ["Violet", "oklch(58% 0.16 295)"],
  ["Pink", "oklch(60% 0.17 350)"],
  ["Orange", "oklch(64% 0.14 45)"],
  ["Gray", "oklch(60% 0.01 196)"],
] as const;

/** With links that go with it. */
function withAccent(look: Look, mode: Mode, written: string): Look {
  const accent = accentFor(written, mode);
  return { ...look, [mode]: { ...look[mode], accent, link: wordsOf(accent, look, mode) } };
}

/** What the theme that is on says, each to be changed. */
function Values({ now, mode }: { readonly now: State; readonly mode: Mode }) {
  const [edited, setEdited] = useState<Mode>();
  const theme = themeOf(now, now.chosen[mode]);
  const { look } = theme;
  const usual = builtIn(theme.base).look;
  const change = (part: Partial<Look>) => {
    appearance.change(theme, { ...look, ...part });
  };
  const shape = (key: keyof typeof SHAPE_RANGES, label: string, unit = "px", digits = 1) => ({
    onReset:
      look[key] === usual[key]
        ? undefined
        : () => {
            change({ [key]: usual[key] });
          },
    control: (
      <NumberControl
        label={label}
        value={look[key]}
        range={SHAPE_RANGES[key]}
        unit={unit}
        digits={digits}
        onChange={(next) => {
          change({ [key]: next });
        }}
      />
    ),
  });
  const accentIsUsual = (["light", "dark"] as const).every((one) => look[one].accent === usual[one].accent);
  const readings = readingsOf(look, mode);
  const colors = { now, mode, edited: edited ?? mode, onEdit: setEdited };
  return (
    <SettingsSection {...PARTS.values}>
      <SettingsRow
        {...PARTS.accent}
        {...(accentIsUsual
          ? {}
          : {
              onReset: () => {
                const [{ accent, link }, night] = [usual.light, usual.dark];
                change({
                  light: { ...look.light, accent, link },
                  dark: { ...look.dark, accent: night.accent, link: night.link },
                });
              },
            })}
        state={<Hard reading={readings["accent"]} />}
        control={
          <span className="flex flex-wrap items-center gap-1.5">
            {ACCENTS.map(([name, color]) => (
              <button
                key={name}
                type="button"
                aria-label={name}
                aria-pressed={look[mode].accent === accentFor(color, mode)}
                className="relative size-5 cursor-pointer rounded-full border border-edge outline-none after:absolute after:-inset-0.5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background aria-pressed:ring-2 aria-pressed:ring-foreground aria-pressed:ring-offset-2 aria-pressed:ring-offset-card"
                style={{ background: color }}
                onClick={() => {
                  change(withAccent(withAccent(look, "light", color), "dark", color));
                }}
              />
            ))}
            <ColorField
              label="Accent"
              value={look[mode].accent}
              isChosen={!ACCENTS.some(([, color]) => look[mode].accent === accentFor(color, mode))}
              onChange={(next) => {
                // The one that is seen is just as it was picked.
                const both = withAccent(withAccent(look, "light", next), "dark", next);
                change({ ...both, [mode]: { ...both[mode], accent: next } });
              }}
            />
          </span>
        }
      />
      <SettingsRow
        {...PARTS.font}
        onReset={
          look.font === usual.font
            ? undefined
            : () => {
                change({ font: usual.font });
              }
        }
        control={
          <FontControl
            key={theme.id}
            label="Font"
            kind="sans"
            value={look.font}
            onChange={(font) => {
              change({ font });
            }}
          />
        }
      />
      {(["size", "density"] as const).map((key) => {
        const { onReset, control } = shape(key, PARTS[key].title, key === "size" ? "px" : "%", key === "size" ? 1 : 0);
        return (
          <SettingsRow
            key={key}
            {...PARTS[key]}
            onReset={onReset}
            control={<span className="flex w-64 max-w-full">{control}</span>}
          />
        );
      })}
      <Group part={PARTS.text}>
        <Value
          label="Code font"
          onReset={
            look.mono === usual.mono
              ? undefined
              : () => {
                  change({ mono: usual.mono });
                }
          }
        >
          <FontControl
            key={theme.id}
            label="Code font"
            kind="mono"
            value={look.mono}
            onChange={(mono) => {
              change({ mono });
            }}
          />
        </Value>
        <Shape label="Messages" {...shape("message", "Size of messages")} />
        <Shape label="Line height" {...shape("leading", "Line height", "", 2)} />
        <Shape label="Code" {...shape("code", "Size of code")} />
        <Shape label="Name weight" {...shape("weight", "Weight of names", "", 0)} />
      </Group>
      <Group part={PARTS.space}>
        <Shape label="Thread" {...shape("column", "Width of a thread", "px", 0)} />
        <Shape label="Sidebar" {...shape("sidebar", "Width of the sidebar", "px", 0)} />
        <Shape label="Corners" {...shape("radius", "Corners", "px", 0)} />
      </Group>
      <PaletteGroup part={PARTS.colors} {...colors}>
        {(palette) => <Grounds {...palette} />}
      </PaletteGroup>
      <PaletteGroup part={PARTS.code} {...colors}>
        {({ palette, usual: before, readings: read, onChange }) => (
          <Many
            of="code"
            now={palette.code}
            usual={before.code}
            readings={read}
            says={CODE_WORDS}
            onChange={(name, color) => {
              onChange({ code: { ...palette.code, [name]: color } });
            }}
            onReset={() => {
              onChange({ code: before.code });
            }}
          />
        )}
      </PaletteGroup>
      <PaletteGroup part={PARTS.terminal} {...colors}>
        {({ palette, usual: before, readings: read, onChange }) => (
          <Many
            of="terminal"
            now={palette.terminal}
            usual={before.terminal}
            readings={read}
            onChange={(name, color) => {
              onChange({ terminal: { ...palette.terminal, [name]: color } });
            }}
            onReset={() => {
              onChange({ terminal: before.terminal });
            }}
          />
        )}
      </PaletteGroup>
    </SettingsSection>
  );
}

const Shape = ({
  label,
  onReset,
  control,
}: {
  readonly label: string;
  readonly onReset: (() => void) | undefined;
  readonly control: ReactNode;
}) => (
  <Value label={label} onReset={onReset}>
    {control}
  </Value>
);

/** Values that few look for, folded until somebody does. */
function Group({ part, children }: { readonly part: SettingsPart; readonly children: ReactNode }) {
  const shown = useContext(ShownThing);
  const isSearched = useIsSearched();
  const [isUnfolded, setIsUnfolded] = useState(shown.id === part.id);
  // Whoever has found it wants what is in it.
  const [isKeptOpen, setIsKeptOpen] = useState(true);
  const open = isSearched ? isKeptOpen : isUnfolded;
  const [visit, setVisit] = useState(shown.visit);
  if (shown.visit !== visit) {
    setVisit(shown.visit);
    setIsUnfolded(isUnfolded || shown.id === part.id);
  }
  const toggle = () => {
    (isSearched ? setIsKeptOpen : setIsUnfolded)(!open);
  };
  return (
    <SettingsRow
      {...part}
      onOpen={toggle}
      control={
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-expanded={open}
          aria-label={`${open ? "Fold" : "Unfold"} ${part.title}`}
          onClick={toggle}
        >
          <FoldChevron isOpen={open} />
        </Button>
      }
    >
      <Fold open={open}>
        <div className="grid gap-1 pt-2">{children}</div>
      </Fold>
    </SettingsRow>
  );
}

interface PaletteProps {
  readonly palette: Palette;
  readonly usual: Palette;
  readonly mode: Mode;
  readonly look: Look;
  readonly readings: Readings;
  readonly onChange: (part: Partial<Palette>) => void;
}

interface PaletteGroupProps {
  readonly part: SettingsPart;
  readonly now: State;
  /** What is shown now, and what is being changed. */
  readonly mode: Mode;
  readonly edited: Mode;
  readonly onEdit: (mode: Mode) => void;
  readonly children: (palette: PaletteProps) => ReactNode;
}

/** Colors, which there are twice: by day and by night. */
const PaletteGroup = ({ part, now, mode, edited, onEdit, children }: PaletteGroupProps) => {
  const theme: NamedTheme = themeOf(now, now.chosen[edited]);
  const { look } = theme;
  return (
    <Group part={part}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pb-2">
        <Choice label={`${part.title} by mode`} size="sm" options={BY_DAY_AND_NIGHT} value={edited} onChange={onEdit} />
        {edited !== mode && (
          <span className="flex flex-wrap items-center gap-2">
            <Note tone="quiet">The app is in {mode} mode now, so you won't see these changes.</Note>
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                appearance.choose({ mode: edited });
              }}
            >
              Go {edited}
            </Button>
          </span>
        )}
      </div>
      {children({
        palette: look[edited],
        usual: builtIn(theme.base).look[edited],
        mode: edited,
        look,
        readings: readingsOf(look, edited),
        onChange: (changed) => {
          appearance.change(theme, { ...look, [edited]: { ...look[edited], ...changed } });
        },
      })}
    </Group>
  );
};

const GROUNDS = [
  ["ground", "Background", "%", 1, undefined],
  ["hue", "Hue", "°", 0, undefined],
  ["tint", "Strength of it", "", 3, undefined],
  ["sidebar", "Sidebar", "%", 1, undefined],
  ["card", "Cards", "%", 1, undefined],
  ["message", "Messages", "%", 1, undefined],
  ["text", "Text", "%", 1, "text"],
  ["quiet", "Quiet text", "%", 1, "quiet"],
  ["lines", "Lines", "%", 1, undefined],
] as const;
const HUES = "linear-gradient(to right in oklch longer hue, oklch(70% 0.12 0), oklch(70% 0.12 360))";
const ROLE_NAMES = { good: "Good", warning: "Warning", danger: "Danger", info: "Info" } as const;

function Grounds({ palette, usual, mode, look, readings, onChange }: PaletteProps) {
  const reset = (part: Partial<Palette>, isUsual: boolean) =>
    isUsual
      ? undefined
      : () => {
          onChange(part);
        };
  return (
    <>
      {GROUNDS.map(([key, label, unit, digits, reading]) => (
        <Value
          key={key}
          label={label}
          reading={reading === undefined ? undefined : readings[reading]}
          onReset={reset({ [key]: usual[key] }, palette[key] === usual[key])}
        >
          <NumberControl
            label={label}
            value={palette[key]}
            range={PALETTE_RANGES[mode][key]}
            unit={unit}
            digits={digits}
            {...(key === "hue" ? { track: HUES } : {})}
            onChange={(next) => {
              onChange({ [key]: next });
            }}
          />
        </Value>
      ))}
      <Value
        label="Accent"
        reading={readings["accent"]}
        onReset={reset({ accent: usual.accent, link: usual.link }, palette.accent === usual.accent)}
      >
        <ColorField
          label="Accent"
          value={palette.accent}
          onChange={(accent) => {
            onChange({ accent, link: wordsOf(accent, look, mode) });
          }}
        />
      </Value>
      <Value
        label="Links"
        reading={readings["link"]}
        onReset={reset({ link: usual.link }, palette.link === usual.link)}
      >
        <ColorField
          label="Links"
          value={palette.link}
          onChange={(link) => {
            onChange({ link });
          }}
        />
      </Value>
      {ROLES.map((role) => (
        <Value
          key={role}
          label={ROLE_NAMES[role]}
          reading={readings[`${role}.mark`]}
          onReset={reset({ [role]: usual[role] }, palette[role].mark === usual[role].mark)}
        >
          <ColorField
            label={ROLE_NAMES[role]}
            value={palette[role].mark}
            onChange={(mark) => {
              // Words in it take more to be read than a mark.
              onChange({ [role]: { mark, words: wordsOf(mark, look, mode) } });
            }}
          />
        </Value>
      ))}
    </>
  );
}

const CODE_WORDS: Readonly<Record<string, string>> = {
  constant: "Values",
  attribute: "Attributes",
  special: "Built in",
  punctuation: "Brackets",
};
const titled = (name: string) => capitalize(name.replace("-", " "));

interface ManyProps {
  readonly of: "code" | "terminal";
  readonly now: Readonly<Record<string, string>>;
  readonly usual: Readonly<Record<string, string>>;
  readonly readings: Readings;
  /** Those that are not called as the theme does. */
  readonly says?: Readonly<Record<string, string>>;
  readonly onChange: (name: string, color: string) => void;
  readonly onReset: () => void;
}

/** Many colors, side by side. */
const Many = ({ of, now, usual, readings, says, onChange, onReset }: ManyProps) => (
  <>
    <div className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-x-4 gap-y-1.5">
      {Object.entries(now).map(([name, color]) => {
        const label = says?.[name] ?? titled(name);
        return (
          <span key={name} className="flex min-h-7 items-center gap-2 text-sm">
            <ColorField
              isSmall
              label={label}
              value={color}
              onChange={(next) => {
                onChange(name, next);
              }}
            />
            <span className="grid min-w-0">
              <span className="truncate">{label}</span>
              <Hard reading={readings[`${of}.${name}`]} />
            </span>
          </span>
        );
      })}
    </div>
    {Object.entries(now).some(([name, color]) => usual[name] !== color) && (
      <Button size="xs" variant="ghost-muted" className="mt-1 w-fit" onClick={onReset}>
        Reset these colors
      </Button>
    )}
  </>
);

export const appearancePage: OwnPage = {
  name: "appearance",
  title: "Appearance",
  icon: PaletteIcon,
  words: "theme colors dark mode font look design style customize",
  parts: Object.values(PARTS),
  Things: function ThemesFound({ children }) {
    const now = useAppearance();
    return children(
      now === undefined
        ? []
        : themesOf(now).map(({ id, name }) => ({ key: id, title: name, detail: PARTS.themes.title, words: "theme" })),
    );
  },
  body: Appearance,
};
