import { readBy } from "@loft/utils/answering";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { LONGEST_THEME_NAME, OwnThemeId, ThemeId, ThemeName } from "@loft/domain/Theme";
import type { Appearance, Look, Mode } from "@loft/domain/Theme";
import { Things } from "@loft/ui/Things";
import { useMode } from "@loft/ui/appearance";
import { Button } from "@loft/ui/button";
import { DialogPresence, FORM_WIDTH, FormDialog, ViewDialog } from "@loft/ui/dialogs";
import { Field, Labeled, text } from "@loft/ui/fields";
import { Failed, State } from "@loft/ui/notes";
import { CopyButton } from "@loft/ui/parts";
import { Textarea } from "@loft/ui/textarea";
import * as Schema from "effect/Schema";
import { ClipboardPasteIcon, CopyPlusIcon, DownloadIcon, MoonIcon, PencilIcon, SunIcon } from "lucide-react";
import { useRef, useState } from "react";

import { appearance } from "#/appearance/appearance.ts";
import { BUILT_IN } from "@loft/client/appearance/builtInThemes";
import { freeName, newThemeId } from "@loft/client/appearance/store";
import { propertiesOf } from "@loft/ui/themeProperties";
import { themeOf } from "@loft/client/appearance/themes";
import type { NamedTheme } from "@loft/client/appearance/themes";
import { readTheme, writeTheme } from "#/components/settings/appearance/themeFile.ts";
import { saveText } from "@loft/ui/download";

/** Those that everybody has, then one's own. */
export const themesOf = (now: Appearance): ReadonlyArray<NamedTheme> => [
  ...BUILT_IN.map(({ id }) => themeOf(now, ThemeId.make(id))),
  ...now.themes.map(({ id }) => themeOf(now, id)),
];

const SWATCHES = ["--background", "--message-surface", "--foreground", "--primary"] as const;

/** A few of its colors, as they are now. */
function Swatches({ look, mode }: { readonly look: Look; readonly mode: Mode }) {
  const properties = propertiesOf(look, mode);
  return (
    <span aria-hidden className="flex overflow-hidden rounded-sm border border-edge">
      {SWATCHES.map((name) => (
        <span key={name} className="h-5 w-3.5" style={{ background: properties[name] }} />
      ))}
    </span>
  );
}

type Opened =
  | { readonly kind: "rename" | "export"; readonly theme: NamedTheme }
  | { readonly kind: "import"; readonly theme?: undefined };

const isName = Schema.is(ThemeName);

export function ThemeList({ part, now }: { readonly part: SettingsPart; readonly now: Appearance }) {
  const mode = useMode();
  const [opened, setOpened] = useState<Opened>();
  const { light, dark } = now.chosen;
  const close = () => {
    setOpened(undefined);
  };
  /** Makes one's own of it, and puts that on. */
  const add = ({ name, base, look }: Pick<NamedTheme, "name" | "base" | "look">, behind?: string) => {
    const id = newThemeId();
    appearance.put({ id, name: freeName(name, now.themes, behind), base, look });
    appearance.choose({ light: id, dark: id });
  };
  const duplicate = (theme: NamedTheme) => {
    add(theme, ", a copy");
  };
  /** Where it is on, if another one is on elsewhere. */
  const detail = ({ id }: NamedTheme) =>
    light === dark ? "" : id === light ? "In light mode" : id === dark ? "In dark mode" : "";
  return (
    <>
      <Things
        {...part}
        empty="No themes yet."
        ways={[
          {
            label: "Copy of the current theme",
            icon: CopyPlusIcon,
            onSelect: () => {
              duplicate(themeOf(now, now.chosen[mode]));
            },
          },
          {
            label: "From a file or text…",
            icon: ClipboardPasteIcon,
            onSelect: () => {
              setOpened({ kind: "import" });
            },
          },
        ]}
        things={themesOf(now)}
        keyOf={({ id }) => id}
        nameOf={({ name }) => name}
        detail={detail}
        // One that is on in both has it in place of the button.
        state={({ id }) => ((id === light) !== (id === dark) ? <State tone="good">On</State> : undefined)}
        control={(theme) => (
          <>
            <Swatches look={theme.look} mode={mode} />
            <span className="grid min-w-10 justify-items-center">
              {theme.id === light && theme.id === dark ? (
                <State tone="good">On</State>
              ) : (
                <Button
                  size="xs"
                  variant="outline"
                  aria-label={`Use ${theme.name}`}
                  onClick={() => {
                    appearance.choose({ light: theme.id, dark: theme.id });
                  }}
                >
                  Use
                </Button>
              )}
            </span>
          </>
        )}
        entries={(theme) => [
          {
            label: "Use in light mode",
            icon: SunIcon,
            onSelect: () => {
              appearance.choose({ light: theme.id });
            },
          },
          {
            label: "Use in dark mode",
            icon: MoonIcon,
            onSelect: () => {
              appearance.choose({ dark: theme.id });
            },
          },
          "separator",
          {
            label: "Duplicate",
            icon: CopyPlusIcon,
            onSelect: () => {
              duplicate(theme);
            },
          },
          !theme.isBuiltIn && {
            label: "Rename…",
            icon: PencilIcon,
            onSelect: () => {
              setOpened({ kind: "rename", theme });
            },
          },
          {
            label: "Export…",
            icon: DownloadIcon,
            onSelect: () => {
              setOpened({ kind: "export", theme });
            },
          },
        ]}
        isLasting={({ isBuiltIn }) => isBuiltIn}
        warning={({ id }) =>
          `${id === light || id === dark ? "This theme is in use, so the default theme will replace it. " : ""}Export it first if you may want it back.`
        }
        onRemove={({ id }) => {
          appearance.remove(OwnThemeId.make(id));
          return Promise.resolve();
        }}
      />
      <DialogPresence>
        {opened === undefined ? undefined : opened.kind === "import" ? (
          <ImportDialog
            onTaken={(theme) => {
              add(theme);
            }}
            onClose={close}
          />
        ) : opened.kind === "export" ? (
          <ExportDialog theme={opened.theme} onClose={close} />
        ) : (
          <FormDialog
            title="Rename the theme"
            onClose={close}
            onSubmit={(form) => {
              const name = text(form, "name");
              if (!isName(name)) {
                return Promise.reject(new Error(`Use 1 to ${LONGEST_THEME_NAME} characters`));
              }
              const { id, base, look } = opened.theme;
              appearance.put({ id: OwnThemeId.make(id), name, base, look });
              return Promise.resolve();
            }}
          >
            <Field label="Name" name="name" required maxLength={LONGEST_THEME_NAME} defaultValue={opened.theme.name} />
          </FormDialog>
        )}
      </DialogPresence>
    </>
  );
}

function ExportDialog({ theme, onClose }: { readonly theme: NamedTheme; readonly onClose: () => void }) {
  const written = writeTheme(theme);
  return (
    <ViewDialog
      width={FORM_WIDTH}
      title={`Export ${theme.name}`}
      actions={
        <>
          <Button
            variant="outline"
            onClick={() => {
              const name = theme.name.replaceAll(/[^\p{L}\d-]+/gu, "-").toLowerCase();
              saveText(written, `${name}.loft-theme.json`, "application/json");
            }}
          >
            Save as a file
          </Button>
          <CopyButton text={written} label="Copy" words="Copy" size="default" variant="default" />
        </>
      }
      onClose={onClose}
    >
      <Textarea
        readOnly
        aria-label="The theme"
        className="font-mono text-xs"
        rows={12}
        value={written}
        onFocus={({ currentTarget }) => {
          currentTarget.select();
        }}
      />
    </ViewDialog>
  );
}

interface ImportDialogProps {
  readonly onTaken: (theme: Pick<NamedTheme, "name" | "base" | "look">) => void;
  readonly onClose: () => void;
}

function ImportDialog({ onTaken, onClose }: ImportDialogProps) {
  const [written, setWritten] = useState("");
  const [problem, setProblem] = useState<Error>();
  const chooser = useRef<HTMLInputElement>(null);
  return (
    <FormDialog
      title="Add a theme"
      description="Loft switches to it right away."
      action="Add"
      onClose={onClose}
      onSubmit={() =>
        readBy(() => {
          onTaken(readTheme(written));
        })
      }
    >
      <Labeled label="The theme" hint="Paste its text, or choose its file.">
        <Textarea
          required
          className="font-mono text-xs"
          rows={10}
          spellCheck={false}
          value={written}
          onChange={({ currentTarget }) => {
            setWritten(currentTarget.value);
          }}
        />
      </Labeled>
      <div>
        <input
          ref={chooser}
          type="file"
          accept=".json,application/json"
          className="hidden"
          aria-label="File of the theme"
          onChange={({ currentTarget }) => {
            const [file] = currentTarget.files ?? [];
            // The same one can be chosen again, after it was changed.
            currentTarget.value = "";
            if (file !== undefined) {
              // What was there before is not to be taken for it.
              setWritten("");
              setProblem(undefined);
              void file.text().then(setWritten, setProblem);
            }
          }}
        />
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            chooser.current?.click();
          }}
        >
          Choose a file…
        </Button>
      </div>
      {problem !== undefined && <Failed error={problem} />}
    </FormDialog>
  );
}
