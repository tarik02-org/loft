import type { Listed, Noted } from "@loft/domain/Licenses";
import * as SearchWords from "@loft/utils/SearchWords";
import { useState } from "react";
import type { ComponentProps } from "react";

import { ViewDialog } from "#/base/dialogs.tsx";
import { Empty } from "#/base/notes.tsx";
import { Outline, OutlineLines } from "#/motion/Outline.tsx";
import { ListFilter } from "#/settings/settingsLayout.tsx";

const keyOf = ({ name, version }: Listed) => `${name} ${version}`;

interface LicenseListProps {
  readonly all: ReadonlyArray<Listed>;
  readonly onOpen: (one: Listed) => void;
}

/** What others made, under a field that finds some of it. */
export function LicenseList({ all, onOpen }: LicenseListProps) {
  const [filter, setFilter] = useState("");
  const words = SearchWords.of(filter);
  const found = all.filter((one) => SearchWords.areIn(`${keyOf(one)} ${one.license}`, words));
  return (
    <div className="space-y-2.5">
      <div className="px-3 sm:px-4">
        <ListFilter label="Search licenses" value={filter} onChange={setFilter} />
      </div>
      {found.length === 0 ? (
        <Empty>Nothing found.</Empty>
      ) : (
        <ul className="overflow-hidden rounded-xl border border-border/60 bg-card shadow-xs/5 max-md:rounded-none max-md:border-0 max-md:bg-transparent max-md:shadow-none">
          {found.map((one) => (
            <li
              key={keyOf(one)}
              className="[contain-intrinsic-size:auto_2.25rem] [content-visibility:auto] not-first:border-t not-first:border-border/50 max-md:border-t-0!"
            >
              <button
                type="button"
                className="flex min-h-9 w-full cursor-pointer items-baseline gap-x-2 px-3 py-2 text-start text-sm outline-none hover:bg-accent/40 focus-visible:bg-accent/60 max-md:min-h-11 max-md:items-center max-md:text-base sm:px-4"
                onClick={() => {
                  onOpen(one);
                }}
              >
                <span className="min-w-0 truncate font-medium max-md:font-normal">{one.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{one.version}</span>
                <span className="ms-auto max-w-2/5 shrink-0 truncate ps-2 text-xs text-muted-foreground">
                  {one.license}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const LINES = [62, 0, 88, 94, 90, 71, 0, 92, 86, 95, 40];

interface LicenseDialogProps {
  readonly one: Listed;
  /** Nothing until it is here. */
  readonly noted: Pick<Noted, "about" | "texts"> | undefined;
  readonly error?: ComponentProps<typeof ViewDialog>["error"];
  readonly onClose: () => void;
}

/** The terms of one of them, as it has them itself. */
export const LicenseDialog = ({ one, noted, error, onClose }: LicenseDialogProps) => (
  <ViewDialog
    title={keyOf(one).trim()}
    description={one.license}
    width="sm:max-w-3xl"
    className="min-h-[50svh] content-start"
    error={error}
    onClose={onClose}
  >
    {noted === undefined ? (
      (error === null || error === undefined) && (
        <Outline>
          <OutlineLines lines={LINES} />
        </Outline>
      )
    ) : (
      <>
        {noted.about !== undefined && <About text={noted.about} />}
        {noted.texts.map((text) => (
          <pre key={text} className="font-mono text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap">
            {text}
          </pre>
        ))}
      </>
    )}
  </ViewDialog>
);

/** With its addresses to press. */
const About = ({ text }: { readonly text: string }) => (
  <p className="wrap-anywhere text-muted-foreground">
    {text.split(/(https?:\/\/\S+)/).map((part, nth) =>
      nth % 2 === 0 ? (
        part
      ) : (
        <a
          key={part}
          href={part}
          target="_blank"
          rel="noreferrer"
          className="text-foreground underline underline-offset-2"
        >
          {part}
        </a>
      ),
    )}
  </p>
);
