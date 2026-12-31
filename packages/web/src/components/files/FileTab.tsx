import { useShortcuts, withKeys } from "@loft/client/commands/context";
import { useCommands } from "@loft/client/commands/offers";
import { fileDraftName } from "@loft/client/files/editing";
import { canWrap, whyOnlyShown } from "@loft/domain/editable";
import { EditingLines } from "@loft/plugin/kit/Editing";
import { CodeOutline } from "@loft/ui/Outline";
import { CodeEditor } from "@loft/ui/CodeEditor";
import type { CodeEditorHandle } from "@loft/ui/CodeEditor";
import { environmentIn } from "@loft/client/equipment/environments";
import { fileUrl } from "@loft/client/queries/environmentFiles";
import { useComputers, useEnvironments, useMachines } from "@loft/client/queries/lists";
import { placeKey } from "@loft/domain/FilePlace";
import type { FileAddress } from "@loft/domain/FilePlace";
import type { Project } from "@loft/domain/Project";
import { isOnlyRead } from "@loft/domain/WorkspaceFile";
import { usePreference, useViewRef } from "@loft/plugin/client/view";
import { MARKED_MILLISECONDS, useWanted } from "@loft/plugin/client/wanted";
import type { AnchoredScrollHandle } from "@loft/ui/AnchoredScroll";
import { Tip } from "@loft/ui/Tip";
import { Anchor } from "@loft/ui/anchor";
import { Button } from "@loft/ui/button";
import { CopyButton, CopyImageButton } from "@loft/ui/parts";
import { onResize } from "@loft/ui/onResize";
import { FILE_KEYS } from "@loft/ui/ownKeys";
import { Toggle } from "@loft/ui/toggle";
import * as FileSize from "@loft/utils/FileSize";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Schema from "effect/Schema";
import { CodeIcon, DownloadIcon, SearchIcon, TextWrapIcon } from "lucide-react";
import { useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";

import { AsleepNotice } from "#/components/environments/EnvironmentState.tsx";
import { TrustOffer } from "#/components/environments/TrustOffer.tsx";
import { FileView } from "@loft/ui/FileView";
import { useFileContent, useFileNow } from "@loft/client/files/fileContent";
import { AboveKeyBar } from "#/components/frame/AboveKeyBar.tsx";
import { LONGEST_READ, MarkdownText, headingIn } from "#/components/files/MarkdownText.tsx";
import { lineAtTop, placeOfLine, unfoldAround } from "@loft/ui/linePlaces";
import { lineIn, useFindInFile } from "#/components/files/useFindInFile.ts";
import { usePlaces } from "@loft/client/files/usePlaces";
import { FindBar } from "@loft/ui/FindBar";
import { fileTabId } from "#/dock/opening.ts";
import { PanelContext, useFocusWhenShown } from "#/dock/panel.ts";
import { useEditing } from "@loft/client/files/useEditing";
import { followLines } from "#/dock/linesAtTop.ts";
import { wantedHeading, wantedLine } from "#/dock/wanted.ts";
import { download } from "@loft/ui/download";
import { isDrawing, isMarkdown, slugsOf } from "@loft/client/files/markdownFiles";
import * as UrlPath from "@loft/utils/UrlPath";

interface FileTabProps {
  readonly project: Project;
  readonly address: FileAddress;
  /** Whether it is in sight: its environment is asked only then. */
  readonly shown: boolean;
}

/** One file, to read and to change. */
export function FileTab({ project, address, shown }: FileTabProps) {
  const { place: at, path } = address;
  const lists = { environments: useEnvironments(), machines: useMachines(), computers: useComputers() };
  const { places, isKnown, error: unknown } = usePlaces(project);
  const place = places.find(({ key }) => key === placeKey(at));
  // What is kept on the server is always there.
  const canBeAsked = place?.environmentId === undefined || environmentIn(lists, place.environmentId).canBeAsked;
  const { file, error } = useFileNow(project.id, address, shown && place !== undefined && canBeAsked);
  const problem = error ?? unknown;
  const url = fileUrl(project.id, address);
  const isFile = file !== undefined && file !== null && file.kind !== "directory";
  const content = useFileContent(isFile ? { path, size: file.size, url, version: file.modifiedAt } : undefined);
  const [wrap, setWrap] = usePreference("file/wrap", Schema.Boolean, true);
  const kept = useViewRef("scroll", Anchor);
  const keptRead = useViewRef("scroll/read", Anchor);
  const root = useRef<HTMLDivElement>(null);
  const scroll = useRef<AnchoredScrollHandle>(null);
  const editor = useRef<CodeEditorHandle>(null);
  /** The line at the top of the editor. */
  const keptLine = useViewRef("scroll/source", Schema.Finite);
  const editing = useEditing(
    project.id,
    address,
    file === null ? null : content._tag === "Text" ? content.text : undefined,
  );
  const { text, isChanged } = editing;
  /** With signs for the characters that nobody sees. */
  const code = content._tag === "Text" ? content.code : undefined;
  // What a message came with stays as it was.
  const isKept = at === null && isOnlyRead(path);
  const whyNot = text === undefined || isChanged || isKept ? undefined : whyOnlyShown(text);
  const canEdit = text !== undefined && !isKept && whyNot === undefined && (isFile || isChanged);
  const hasText = text !== undefined && isMarkdown(path);
  const isDrawn = isFile && isDrawing(path);
  const isReadable = isDrawn || (hasText && text.length <= LONGEST_READ);
  const { isRead: wantsRead, toggle } = useReading(fileTabId(address), {
    root,
    scroll,
    lineAtTop: () => editor.current?.lineAtTop() ?? (root.current === null ? 1 : lineAtTop(root.current)),
    onSource: keptLine.write,
  });
  const tabId = fileTabId(address);
  useEffect(
    () =>
      followLines(tabId, () => editor.current?.lineAtTop() ?? (root.current === null ? 1 : lineAtTop(root.current))),
    [tabId],
  );
  const isRead = isReadable && wantsRead;
  const isEdited = canEdit && !isRead;
  const [isDrawnToEdit, setIsDrawnToEdit] = useState(false);
  if (isDrawnToEdit && !isEdited) {
    setIsDrawnToEdit(false);
  }
  const find = useFindInFile({ code: isEdited || (isDrawn && isRead) ? undefined : code, isRead, root, scroll });
  const startFind = isEdited
    ? () => {
        editor.current?.find();
      }
    : find.start;
  const panel = useContext(PanelContext);
  useCommands(
    { "file.save": canEdit ? editing.save : undefined, "thread.find": isEdited ? startFind : undefined },
    { when: () => panel?.dock.api.activePanel?.id === panel?.api.id },
  );
  const { labelOf } = useShortcuts();
  const marked = useLine(fileTabId(address), {
    code: isRead ? undefined : !isEdited ? code : isDrawnToEdit ? text : undefined,
    root,
    show: (line) => {
      if (isEdited) {
        return editor.current?.showLine(line) === true;
      }
      const row = lineIn(root.current, line);
      return row !== null && scroll.current?.show(row) === true;
    },
  });
  const goTo = useHeading(fileTabId(address), isRead, root, scroll);
  /** On a phone its keyboard would come with it. */
  const focusEditor = () => window.matchMedia("(pointer: fine)").matches && editor.current?.focus() === true;
  useFocusWhenShown(() => {
    if (focusEditor()) {
      return;
    }
    const page = root.current?.querySelector<HTMLElement>("[data-anchored-scroll]");
    (page ?? root.current)?.focus({ preventScroll: true });
  });

  const said =
    isKnown && place === undefined
      ? "This file's folder is no longer in the project."
      : file === null && !isChanged
        ? "This file no longer exists."
        : file?.kind === "directory"
          ? "This is a folder."
          : undefined;
  const isWrappable = text === undefined || canWrap(text);
  const folder = path.slice(0, path.length - PosixPath.name(path).length);
  return (
    <div {...(canEdit ? FILE_KEYS : {})} className="flex size-full min-w-0 flex-col bg-background text-sm">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border/60 ps-3 pe-2 max-md:h-12 max-md:gap-0 max-md:pe-0.5 max-md:[&_button]:h-11 max-md:[&_button]:min-w-11 max-md:[&_button_svg]:size-5!">
        <Tip whenCut says={path}>
          <span className="min-w-0 truncate font-mono text-xs" dir="ltr">
            <span className="text-faint-foreground">
              {at === null || place === undefined ? "" : `${place.label}/`}
              {folder}
            </span>
            {PosixPath.name(path)}
          </span>
        </Tip>
        {isFile && (
          <span className="shrink-0 ps-2 text-xs text-faint-foreground tabular-nums max-md:hidden">
            {FileSize.say(file.size)}
          </span>
        )}
        <span className="flex-1" />
        {isChanged && (
          <Button
            size="xs"
            className="shrink-0"
            title={withKeys("Save", labelOf("file.save"))}
            disabled={editing.isSaving}
            onClick={editing.save}
          >
            Save
          </Button>
        )}
        {/* A drawing may be too long for its text to be read, and can be seen all the same. */}
        {(isDrawn || (hasText && (isFile || isChanged))) && (
          <Toggle
            aria-label="Source"
            title={isReadable ? "Source" : "This file is too long to show formatted"}
            variant="ghost"
            size="sm"
            disabled={!isReadable}
            pressed={!isRead}
            onPressedChange={toggle}
          >
            <CodeIcon className="size-3.5" />
          </Toggle>
        )}
        {text !== undefined && (isFile || isChanged) && (
          <>
            {!isRead && (
              <Toggle
                aria-label="Wrap long lines"
                title="Wrap long lines"
                variant="ghost"
                size="sm"
                disabled={!isWrappable}
                pressed={wrap && isWrappable}
                onPressedChange={setWrap}
              >
                <TextWrapIcon className="size-3.5" />
              </Toggle>
            )}
            {!(isDrawn && isRead) && (
              <Button size="icon-xs" variant="ghost-muted" aria-label="Find" title="Find" onClick={startFind}>
                <SearchIcon />
              </Button>
            )}
            <CopyButton text={text} label="Copy text" size="icon-xs" />
          </>
        )}
        {isFile && (isDrawn || content._tag === "Picture") && <CopyImageButton url={url} />}
        {isFile && (
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label="Download"
            title="Download"
            onClick={() => {
              download(url, PosixPath.name(path));
            }}
          >
            <DownloadIcon />
          </Button>
        )}
      </div>
      <div ref={root} tabIndex={-1} data-find-marks="" className="relative flex min-h-0 flex-1 flex-col outline-none">
        {find.bar !== undefined && <FindBar {...find.bar} />}
        {said !== undefined ? (
          <p className="m-auto p-6 text-xs text-muted-foreground">{said}</p>
        ) : isEdited ? (
          <>
            <CodeEditor
              ref={editor}
              path={path}
              text={text}
              wrap={wrap && isWrappable}
              kept={keptLine}
              onChange={(next) => {
                editing.change(next);
                // Another file would take the place of one that is only looked at.
                panel?.dock.keep(panel.api.id);
              }}
              onReady={() => {
                setIsDrawnToEdit(true);
                // It was to have the focus before it was there.
                if (document.activeElement === root.current) {
                  focusEditor();
                }
              }}
            />
            {/* Or its last lines could not be scrolled up from under the bar. */}
            <AboveKeyBar />
          </>
        ) : file === undefined && problem !== null ? (
          <div className="m-auto flex flex-col items-center gap-2 p-6 text-xs">
            <p className="wrap-anywhere text-error-foreground">{problem.message}</p>
            <TrustOffer error={problem} />
          </div>
        ) : file === undefined ? (
          <CodeOutline />
        ) : isDrawn && isRead ? (
          <FileView
            path={path}
            content={{ _tag: "Picture", url: UrlPath.make`${UrlPath.raw(url)}&at=${file.modifiedAt}` }}
            kept={kept}
          />
        ) : hasText && isRead && place !== undefined ? (
          <MarkdownText
            text={text}
            address={address}
            place={place}
            urlOf={(other) => fileUrl(project.id, other)}
            goTo={(heading) => {
              goTo(heading);
            }}
            kept={keptRead}
            handle={scroll}
          />
        ) : (
          isFile && <FileView path={path} content={content} kept={kept} wrap={wrap} marked={marked} handle={scroll} />
        )}
      </div>
      {/* Below the text, which stays where it is as they come and go. */}
      {place?.environmentId !== undefined && (
        <AsleepNotice environmentId={place.environmentId} className="shrink-0 border-t border-torder/60 px-3 py-1.5" />
      )}
      <EditingLines
        name={fileDraftName(address)}
        path={path}
        editing={editing}
        isGone={file === null}
        whyNot={isRead ? undefined : whyNot}
        offer={(saveError) => <TrustOffer error={saveError} />}
      />
    </div>
  );
}

interface Shown {
  readonly root: RefObject<HTMLElement | null>;
  readonly scroll: RefObject<AnchoredScrollHandle | null>;
}

interface Reading extends Shown {
  readonly lineAtTop: () => number;
  /** Before its source is shown, with the line that is to be at the top. */
  readonly onSource: (line: number) => void;
}

/**
 * Whether Markdown is shown as a text to read, which is the same for all files, or as it is written. Who is led to a line
 * sees that, and who is led to a heading the text, whatever they have chosen. What was at the top stays there.
 */
function useReading(tabId: string, { root, scroll, lineAtTop: topNow, onSource }: Reading) {
  const [isUsual, setIsUsual] = usePreference("file/read", Schema.Boolean, true);
  const line = useWanted(wantedLine, tabId);
  const heading = useWanted(wantedHeading, tabId);
  /** For this tab, until somebody changes it. */
  const [led, setLed] = useState<boolean>();
  const ledNow = line !== undefined ? false : heading !== undefined ? true : led;
  if (ledNow !== led) {
    setLed(ledNow);
  }
  const isRead = ledNow ?? isUsual;
  /** The line that was at the top as somebody changed it. */
  const left = useRef<{ readonly line: number; readonly isRead: boolean }>(undefined);
  useLayoutEffect(() => {
    if (left.current?.isRead !== isRead || root.current === null) {
      return;
    }
    const found = placeOfLine(root.current, left.current.line);
    left.current = undefined;
    if (found !== undefined) {
      scroll.current?.showTop(found.row, found.below);
    }
  }, [isRead, root, scroll]);
  return {
    isRead,
    toggle: () => {
      const top = topNow();
      left.current = { line: top, isRead: !isRead };
      if (isRead) {
        onSource(top);
      }
      setLed(undefined);
      setIsUsual(!isRead);
    },
  };
}

/** Goes to a heading of the text, also to one that somebody was led to from elsewhere, once it is on the page. */
function useHeading(tabId: string, isRead: boolean, root: Shown["root"], scroll: Shown["scroll"]) {
  const wanted = useWanted(wantedHeading, tabId);
  const goTo = (name: string): boolean => {
    const heading = root.current === null ? undefined : headingIn(root.current, name, slugsOf);
    if (heading === undefined) {
      return false;
    }
    unfoldAround(heading);
    return scroll.current?.showTop(heading) === true;
  };
  const reach = useEffectEvent(() => {
    // One that is not there leads to the top, where the file is anyway.
    if (wanted !== undefined && (root.current?.clientHeight ?? 0) > 0) {
      goTo(wanted.name);
      wantedHeading.done(tabId, wanted);
    }
  });
  const isWanted = wanted !== undefined && isRead;
  useEffect(() => {
    const element = root.current;
    return isWanted && element !== null ? onResize([element], reach) : undefined;
  }, [isWanted, root]);
  return goTo;
}

interface Leading {
  /** Nothing as long as its lines are not there. */
  readonly code: string | undefined;
  readonly root: Shown["root"];
  /** Answers whether it could. */
  readonly show: (line: number) => boolean;
}

/** Goes to the line that somebody was led to, once it is on the page and in sight, and answers with it for a moment. */
function useLine(tabId: string, { code, root, show }: Leading): number | undefined {
  const wanted = useWanted(wantedLine, tabId);
  const [marked, setMarked] = useState<number>();
  const reach = useEffectEvent(() => {
    if (wanted === undefined || code === undefined) {
      return;
    }
    // The file may have fewer lines by now.
    const line = Math.min(wanted.line, code.split("\n").length);
    if (show(line)) {
      setMarked(line);
      wantedLine.done(tabId, wanted);
    }
  });
  const isWanted = wanted !== undefined && code !== undefined;
  useEffect(() => {
    const element = root.current;
    // A tab that comes to the front has its size only a moment later.
    return isWanted && element !== null ? onResize([element], reach) : undefined;
  }, [isWanted, root]);
  useEffect(() => {
    if (marked === undefined) {
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setMarked(undefined);
    }, MARKED_MILLISECONDS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [marked]);
  return marked;
}
