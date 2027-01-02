import { skillFileUrl } from "@loft/client/queries/skills";
import { MANIFEST } from "@loft/domain/Skill";
import type { OfferId, SkillFile } from "@loft/domain/Skill";
import { usePaneSize } from "@loft/plugin/client/view";
import { SidePane } from "@loft/ui/SidePane";
import type { Anchor } from "@loft/ui/anchor";
import { keptHere } from "@loft/ui/kept";
import { useIsOneColumn } from "@loft/ui/useIsPhone";
import { cn } from "@loft/ui/utils";
import { TriangleAlertIcon } from "lucide-react";
import { useMemo, useState } from "react";
import type { ReactNode } from "react";

import { Tree } from "@loft/ui/Tree";
import { FilePreview } from "#/components/files/FilePreview.tsx";
import { FilesButton } from "#/components/skills/FilesButton.tsx";
import { isProgram } from "#/components/skills/skillFiles.ts";

interface SkillBrowserProps {
  readonly files: ReadonlyArray<SkillFile>;
  /** Where a skill is that was only found. */
  readonly offer?: OfferId | undefined;
  readonly className?: string;
  /** Shown instead of what is in a file. */
  readonly instead?: (file: SkillFile) => ReactNode;
}

/** The files of a skill, to look into before and after it is imported. */
export function SkillBrowser({ files, offer, className, instead }: SkillBrowserProps) {
  const [selected, setSelected] = useState<string>();
  const isOneColumn = useIsOneColumn();
  const paneSize = usePaneSize("skill-files");
  const [folded, onFold] = useState<ReadonlySet<string>>(new Set());
  const [kept] = useState(() => keptHere<Anchor>());
  // The tree is filled and folded by effects, which go by these.
  const view = useMemo(() => ({ folded, onFold, kept }), [folded, kept]);
  const listed = useMemo(
    () => files.map(({ path, size }) => ({ path: `/${path}`, kind: "file" as const, size })),
    [files],
  );
  const programs = new Set(files.filter(isProgram).map(({ path }) => `/${path}`));
  const current =
    files.find(({ path }) => `/${path}` === selected) ?? files.find(({ path }) => path === MANIFEST) ?? files[0];
  const shown = current !== undefined && (
    <section aria-label={current.path} className="flex min-h-0 min-w-0 flex-1 flex-col">
      {instead?.(current) ?? (
        <>
          {isOneColumn && files.length > 1 && (
            <p className="shrink-0 truncate border-b px-3 py-1.5 font-mono text-xs">{current.path}</p>
          )}
          <SkillFilePreview key={current.path} file={current} offer={offer} />
        </>
      )}
    </section>
  );
  if (isOneColumn) {
    return (
      <div className={cn("flex h-96 min-h-0 flex-col gap-3", className)}>
        <div className="flex min-h-0 flex-1 overflow-hidden rounded-lg border bg-background">{shown}</div>
        {files.length > 1 && (
          <FilesButton
            files={files}
            current={current}
            onSelect={(path) => {
              setSelected(`/${path}`);
            }}
          />
        )}
      </div>
    );
  }
  return (
    <div className={cn("flex h-96 min-h-0 overflow-hidden rounded-lg border bg-background", className)}>
      <SidePane label="Width of the file tree" side="start" size={paneSize} usual={240}>
        <Tree
          files={listed}
          selected={`/${MANIFEST}`}
          view={view}
          detail={(path) => (programs.has(path) ? "runs" : undefined)}
          onSelect={(path) => {
            // A folder has nothing to show.
            setSelected((before) => (listed.some((file) => file.path === path) ? path : before));
          }}
        />
      </SidePane>
      {shown}
    </div>
  );
}

/** Each begins at its top. */
export function SkillFilePreview({ file, offer }: { readonly file: SkillFile; readonly offer: OfferId | undefined }) {
  const [kept] = useState(() => keptHere<Anchor>());
  return <FilePreview path={file.path} size={file.size} url={skillFileUrl(file, offer)} version={0} kept={kept} />;
}

const NONE: ReadonlyArray<string> = [];

/** What a person should know before they trust a skill. */
export function Remarks({
  problems = NONE,
  notes,
}: {
  readonly problems?: ReadonlyArray<string>;
  readonly notes: ReadonlyArray<string>;
}) {
  return (
    problems.length + notes.length > 0 && (
      <ul className="grid gap-1.5 text-xs">
        {[...problems.map((text) => ({ text, bad: true })), ...notes.map((text) => ({ text, bad: false }))].map(
          ({ text, bad }) => (
            <li key={text} className={cn("flex gap-1.5", bad ? "text-error-foreground" : "text-muted-foreground")}>
              <TriangleAlertIcon aria-hidden className={cn("mt-px size-3.5 shrink-0", !bad && "text-warning")} />
              <span className="min-w-0 wrap-anywhere">{text}</span>
            </li>
          ),
        )}
      </ul>
    )
  );
}
