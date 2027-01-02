import { useFileContent } from "@loft/client/files/fileContent";
import { frontmatterOf } from "@loft/client/files/frontmatter";
import { isMarkdown, isPicture, linkedFrom, pathFrom, slugsOf, toldFrom } from "@loft/client/files/markdownFiles";
import { skillFileUrl } from "@loft/client/queries/skills";
import { showHidden } from "@loft/domain/hiddenText";
import { MANIFEST } from "@loft/domain/Skill";
import type { SkillFile } from "@loft/domain/Skill";
import { useViewSet } from "@loft/plugin/client/view";
import { FileNamesContext } from "@loft/ui/FileName";
import { FileView } from "@loft/ui/FileView";
import { FrontmatterTable } from "@loft/ui/FrontmatterTable";
import { Markdown } from "@loft/ui/Markdown";
import type { Anchor } from "@loft/ui/anchor";
import { allowHtml } from "@loft/ui/html";
import { keptHere } from "@loft/ui/kept";
import { TextPlaceContext } from "@loft/ui/textPlace";
import type { TextPlace } from "@loft/ui/textPlace";
import type { NamedFile } from "@loft/utils/fileNames";
import { useMemo, useRef, useState } from "react";

import { headingIn, LONGEST_READ } from "#/components/files/MarkdownText.tsx";

/** Whether a file can be read as it is meant, and not only as it is written. */
export const canBeRead = ({ path, size }: SkillFile): boolean => isMarkdown(path) && size <= LONGEST_READ;

interface SkillTextProps {
  readonly file: SkillFile;
  readonly files: ReadonlyArray<SkillFile>;
  readonly isSource: boolean;
  readonly onSelect: (path: string) => void;
}

/** A file of a skill, to read. */
export function SkillText({ file, files, isSource, onSelect }: SkillTextProps) {
  const content = useFileContent({ path: file.path, size: file.size, url: skillFileUrl(file), version: 0 });
  const [kept] = useState(() => keptHere<Anchor>());
  return content._tag === "Text" && canBeRead(file) && !isSource ? (
    <Read text={content.text} file={file} files={files} onSelect={onSelect} />
  ) : (
    <div className="flex min-h-24 min-w-0 flex-1 flex-col px-3 md:px-2">
      <FileView path={file.path} content={content} kept={kept} />
    </div>
  );
}

/** The top of a skill is a folder of its own, and nothing is above it. */
const AT = { at: null, folder: "", environment: undefined } as const;
/** The name stands above it already, and what it is for in the list. */
const SAID = new Set(["name", "description"]);

function Read({ text, file, files, onSelect }: Omit<SkillTextProps, "isSource"> & { readonly text: string }) {
  const wraps = useViewSet("wrapped");
  const root = useRef<HTMLDivElement>(null);
  const path = `/${file.path}`;
  const { entries, body } = useMemo(() => {
    const front = frontmatterOf(text);
    return {
      entries: (front?.entries ?? []).filter(({ key }) => file.path !== MANIFEST || !SAID.has(key)),
      body: showHidden(text.slice(front?.end ?? 0)),
    };
  }, [text, file.path]);
  const inside = ({ name, from = "" }: Pick<NamedFile, "name" | "from">) => {
    const whole = pathFrom(`${from}/-`, AT, name);
    return files.find((one) => `/${one.path}` === whole);
  };
  const place: TextPlace = {
    from: toldFrom(path, AT),
    linked: (linked) => linkedFrom({ place: null, path }, AT, linked),
    picture: (name) => {
      const picture = inside({ name, ...toldFrom(path, AT) });
      return picture !== undefined && isPicture(picture.path) ? skillFileUrl(picture) : undefined;
    },
    goTo: (name) => {
      if (root.current !== null) {
        headingIn(root.current, name, slugsOf)?.scrollIntoView({ block: "start" });
      }
    },
  };
  const names = {
    has: (named: NamedFile) => Promise.resolve(inside(named) !== undefined),
    open: (named: NamedFile) => {
      const found = inside(named);
      if (found !== undefined) {
        onSelect(found.path);
      }
    },
  };
  return (
    <div ref={root} className="min-w-0 px-3 py-1 md:px-6 max-md:text-base">
      {entries.length > 0 && <FrontmatterTable entries={entries} />}
      <FileNamesContext value={names}>
        <TextPlaceContext value={place}>
          <Markdown text={body} html={allowHtml} wraps={wraps} />
        </TextPlaceContext>
      </FileNamesContext>
    </div>
  );
}
