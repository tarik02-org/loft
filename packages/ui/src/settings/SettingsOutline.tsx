import { Outline, OutlineBar } from "#/motion/Outline.tsx";
import { SettingsSection } from "#/settings/settingsLayout.tsx";

const LETTERS = [
  [14, 30],
  [20, 24],
  [11, 34],
] as const;

interface RowsToComeProps {
  readonly count?: number;
  /** Whether they have a second line. */
  readonly hasDetail?: boolean;
}

/** Rows as those of `SettingsRow`, in the same places. */
export const RowsToCome = ({ count = 3, hasDetail = true }: RowsToComeProps) =>
  LETTERS.slice(0, count).map(([name, detail]) => (
    <div key={name} aria-hidden className="breathes px-3 py-3 max-md:py-2 sm:px-4">
      <div className="flex min-h-7 items-center justify-between gap-4 max-md:min-h-8">
        <div className="min-w-0 flex-1">
          <div className="flex h-5 items-center text-sm">
            <OutlineBar letters={name} />
          </div>
          {hasDetail && (
            <div className="mt-1 flex h-5 items-center text-xs">
              <OutlineBar letters={detail} />
            </div>
          )}
        </div>
        <OutlineBar letters={6} className="text-xs" />
      </div>
    </div>
  ));

interface SectionToCome extends RowsToComeProps {
  /** Its real title, or nothing for what the page itself is about. */
  readonly title?: string;
  readonly description?: string | undefined;
}
const ONE_LIST: ReadonlyArray<SectionToCome> = [{}];

/** The outline of a page of the settings: the titles that are known already, and rows where those will be. */
export const SettingsOutline = ({ sections = ONE_LIST }: { readonly sections?: ReadonlyArray<SectionToCome> }) => (
  <Outline hasWords className="flex flex-col gap-8 max-md:gap-5">
    {sections.map(({ title = "", description, ...rows }) => (
      <SettingsSection
        key={title}
        id={title === "" ? null : `outline ${title}`}
        title={title}
        description={description}
      >
        <RowsToCome {...rows} />
      </SettingsSection>
    ))}
  </Outline>
);
