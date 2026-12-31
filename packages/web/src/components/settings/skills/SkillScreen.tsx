import { useSkillFiles } from "@loft/client/queries/skills";
import type { OfferId, Skill, SkillFile } from "@loft/domain/Skill";
import { MANIFEST } from "@loft/domain/Skill";
import { Sheet } from "@loft/ui/Sheet";
import { Button } from "@loft/ui/button";
import { DialogTitle } from "@loft/ui/dialog";
import { Note } from "@loft/ui/notes";
import * as FileSize from "@loft/utils/FileSize";
import * as Plural from "@loft/utils/Plural";
import { ChevronLeftIcon, ListTreeIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { Remarks, SkillFilePreview } from "#/components/settings/skills/SkillBrowser.tsx";
import { SkillChanges } from "#/components/settings/skills/SkillChanges.tsx";
import { NewerTick, TakeTick } from "#/components/settings/skills/SkillTicks.tsx";
import { titleOf } from "#/components/settings/skills/choosables.ts";
import type { Choosable, Ticks } from "#/components/settings/skills/choosables.ts";
import { isProgram } from "#/components/settings/skills/skillFiles.ts";

interface SkillScreenProps {
  readonly one: Choosable;
  readonly offer: OfferId;
  readonly ticks: Ticks;
  /** The field for its name here, for one that is not here yet. */
  readonly naming: ReactNode;
  readonly onTick: (kind: keyof Ticks) => void;
  readonly onBack: () => void;
}

/** One skill in the place of the list, where there is no room beside that. */
export function SkillScreen({ one, offer, ticks, naming, onTick, onBack }: SkillScreenProps) {
  const { found, taken, isNewer } = one;
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
  }, []);
  const isBroken = taken === undefined && (found?.problems.length ?? 0) > 0;
  const about = (
    <>
      {found === undefined ? (
        <Note tone="warning">This skill is no longer at its source. Your copy stays.</Note>
      ) : (
        <>
          {found.description !== "" && <p className="wrap-anywhere text-muted-foreground">{found.description}</p>}
          <Remarks problems={found.problems} notes={found.notes} />
        </>
      )}
    </>
  );
  const choice = (
    <>
      <TakeTick
        className={TICK}
        one={one}
        ticks={ticks}
        onTick={() => {
          onTick(taken === undefined ? "added" : "dropped");
        }}
      >
        {taken === undefined ? "Import" : "Keep"}
      </TakeTick>
      {isNewer && (
        <NewerTick
          className={TICK}
          one={one}
          ticks={ticks}
          onTick={() => {
            onTick("updated");
          }}
        >
          Newer version
        </NewerTick>
      )}
    </>
  );
  return (
    <>
      <header className="flex shrink-0 items-center gap-1 ps-2 pe-14 pt-2 pb-1">
        <Button size="icon" variant="ghost-muted" aria-label="Back" onClick={onBack}>
          <ChevronLeftIcon className="size-6" />
        </Button>
        <DialogTitle ref={title} tabIndex={-1} className="min-w-0 truncate outline-none">
          {titleOf(one)}
        </DialogTitle>
      </header>
      {taken === undefined ? (
        <Files
          about={about}
          naming={isBroken ? undefined : naming}
          files={isBroken ? [] : (found?.files ?? [])}
          offer={offer}
          choice={choice}
        />
      ) : (
        <Taken skill={taken} newer={isNewer ? found : undefined} offer={offer} about={about} choice={choice} />
      )}
    </>
  );
}

const TICK = "flex h-full cursor-pointer items-center gap-2.5 px-2 text-base";
const ABOUT = "grid content-start gap-3 overflow-y-auto overscroll-y-contain px-6 pt-1 pb-3 text-sm";

interface TakenProps {
  readonly skill: Skill;
  readonly newer: Choosable["found"];
  readonly offer: OfferId;
  readonly about: ReactNode;
  readonly choice: ReactNode;
}

function Taken({ skill: { name, current }, newer, offer, about, choice }: TakenProps) {
  const { data, error } = useSkillFiles(name, current.digest);
  if (error === null && newer === undefined) {
    return <Files about={about} files={data?.current ?? []} choice={choice} />;
  }
  return (
    <>
      <div className={`${ABOUT} min-h-0 flex-1`}>
        {about}
        {error !== null ? (
          <Note tone="bad" role="alert">
            {error.message}
          </Note>
        ) : (
          data !== undefined &&
          newer !== undefined && <SkillChanges before={data.current} after={newer.files} offer={offer} />
        )}
      </div>
      <Foot>{choice}</Foot>
    </>
  );
}

const Foot = ({ children }: { readonly children: ReactNode }) => (
  <div className="shrink-0 border-t bg-muted/72 pb-(--safe-bottom) in-data-keyboard:hidden">
    <div className="flex h-13 items-center gap-2 px-4">{children}</div>
  </div>
);

interface FilesProps {
  readonly about: ReactNode;
  readonly naming?: ReactNode;
  readonly files: ReadonlyArray<SkillFile>;
  /** Where a skill is that was only found. */
  readonly offer?: OfferId;
  readonly choice: ReactNode;
}

/** One file over all of the width, and the others from below. */
function Files({ about, naming, files, offer, choice }: FilesProps) {
  const [selected, setSelected] = useState(MANIFEST);
  const [isListOpen, setIsListOpen] = useState(false);
  const current = files.find(({ path }) => path === selected) ?? files[0];
  const count = Plural.count(files.length, "file");
  return (
    <>
      {/* The file scrolls by itself, so what is above it leaves it most of the room. */}
      <div className={`${ABOUT} max-h-2/5 shrink-0`}>{about}</div>
      {naming !== undefined && <div className="grid shrink-0 gap-2 px-6 pb-3">{naming}</div>}
      <section aria-label={current?.path} className="flex min-h-0 flex-1 flex-col border-t bg-background">
        {current !== undefined && files.length > 1 && (
          <p className="shrink-0 truncate border-b px-3 py-1.5 font-mono text-xs">{current.path}</p>
        )}
        {current !== undefined && <SkillFilePreview key={current.path} file={current} offer={offer} />}
      </section>
      <Foot>
        {choice}
        {files.length > 1 && (
          <Button
            variant="secondary"
            className="ms-auto"
            onClick={() => {
              setIsListOpen(true);
            }}
          >
            <ListTreeIcon />
            {count}
          </Button>
        )}
      </Foot>
      <Sheet open={isListOpen} label="Files" onOpenChange={setIsListOpen}>
        <h2 className="px-5 pb-2 text-lg font-semibold">{count}</h2>
        <ul aria-label="Files" className="px-2">
          {files.map((file) => (
            <li key={file.path}>
              <button
                type="button"
                aria-current={file === current}
                className="flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-(--control-radius) px-3 py-1.5 text-start text-base outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-accent aria-[current=true]:bg-chosen"
                onClick={() => {
                  setSelected(file.path);
                  setIsListOpen(false);
                }}
              >
                <span className="min-w-0 flex-1 wrap-anywhere">{file.path}</span>
                <span className="shrink-0 text-sm text-faint-foreground tabular-nums">
                  {isProgram(file) ? "runs" : FileSize.say(file.size)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
    </>
  );
}
