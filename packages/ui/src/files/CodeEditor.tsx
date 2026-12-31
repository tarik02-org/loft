import { VirtualizedFile } from "@pierre/diffs";
import { Editor } from "@pierre/diffs/edit";
import type { EditorFactory } from "@pierre/diffs/edit";
import { EditProvider, File, Virtualizer } from "@pierre/diffs/react";
import { useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { Ref } from "react";

import { cn } from "#/base/utils.ts";
import editorCss from "#/files/editor.css?inline";
import { textChanges } from "#/files/textChanges.ts";
import { useMode } from "#/page/appearance.ts";
import { CODE_KEYS } from "#/page/ownKeys.ts";
import type { Kept } from "#/page/kept.ts";
import { EDITOR_COLORS, EDITOR_THEMES } from "#/text/codeTheme.ts";

export interface CodeEditorHandle {
  /** Leads to a line, in the middle of what is in sight; `false` as long as it cannot. */
  readonly showLine: (line: number) => boolean;
  readonly lineAtTop: () => number;
  readonly find: () => void;
  /** `false` as long as nothing is drawn yet. */
  readonly focus: () => boolean;
}

interface CodeEditorProps {
  readonly path: string;
  /**
   * One that is not what was typed was changed elsewhere: what one reads stays where it is, and what was before that
   * cannot be undone, as it was no change of the person.
   */
  readonly text: string;
  readonly onChange: (text: string) => void;
  /** Once it is drawn. */
  readonly onReady?: () => void;
  readonly wrap: boolean;
  /** The line at the top. */
  readonly kept: Kept<number | undefined>;
  readonly ref?: Ref<CodeEditorHandle>;
}

const create: EditorFactory<undefined, undefined> = (type, options, key) => new Editor(type, options, key);

/** What the library lets one reach only once it has put the two together. */
interface Attached {
  readonly editor: Editor<"file">;
  readonly drawn: VirtualizedFile;
}

const viewportOf = ({ drawn }: Attached): HTMLElement | undefined => {
  const viewport = drawn.getEditorViewport();
  return viewport instanceof HTMLElement ? viewport : undefined;
};

/** The first line in sight, and how much of it is above that. */
function topLine(attached: Attached): number {
  const scrolled = viewportOf(attached)?.scrollTop ?? 0;
  const next = attached.drawn.getNumericScrollAnchor(scrolled);
  if (scrolled === 0 || next === undefined) {
    return 1;
  }
  const cut = next.top > scrolled ? attached.drawn.getLinePosition(next.lineNumber - 1) : undefined;
  return cut === undefined || cut.height === 0
    ? next.lineNumber
    : next.lineNumber - 1 + (scrolled - cut.top) / cut.height;
}

function scrollToTop({ editor, drawn }: Attached, line: number): void {
  const place = drawn.getLinePosition(Math.floor(line));
  if (place !== undefined) {
    const { selections, view } = editor.getViewState();
    // By the editor, or it would go on to the caret after an edit.
    editor.setViewState({
      ...(selections === undefined ? {} : { selections }),
      view: { scrollLeft: view?.scrollLeft ?? 0, scrollTop: line <= 1 ? 0 : place.top + (line % 1) * place.height },
    });
  }
}

function hasSelection(attached: Attached | undefined): boolean {
  const selections = attached?.editor.getViewState().selections ?? [];
  return (
    selections.length > 1 ||
    selections.some(({ start, end }) => start.line !== end.line || start.character !== end.character)
  );
}

/** Has another text in it, and forgets what could be undone. */
function replaceText({ editor, drawn }: Attached, text: string): void {
  const { edits, lineAfter } = textChanges(editor.getText(), text);
  const top = topLine({ editor, drawn });
  editor.applyEdits([...edits], false);
  editor.getEditState()?.document.clearHistory();
  scrollToTop({ editor, drawn }, lineAfter(top));
}

const begin = (path: string, text: string, round: number) => ({
  file: { name: path, contents: text, cacheKey: `${path} ${round}` },
  round,
});

/** The text of a file, to read and to change. Its lines are drawn only where they are in sight. */
export function CodeEditor({ path, text, onChange, onReady, wrap, kept, ref }: CodeEditorProps) {
  const attached = useRef<Attached>(undefined);
  const [begun, setBegun] = useState(() => begin(path, text, 0));
  /** What the editor has. While one writes, it is not given that again. */
  const held = useRef(text);
  const [isAttached, setIsAttached] = useState(false);
  /** The editor goes on with what it was made with. */
  const tell = useRef(onChange);
  useLayoutEffect(() => {
    tell.current = onChange;
  });
  useLayoutEffect(() => {
    if (!isAttached || attached.current === undefined || text === held.current) {
      return;
    }
    held.current = text;
    replaceText(attached.current, text);
    if (attached.current.editor.getText() !== text) {
      // It keeps the kind of line ending that it began with.
      attached.current = undefined;
      setIsAttached(false);
      setBegun(({ round }) => begin(path, text, round + 1));
    }
  }, [isAttached, path, text]);
  const themeType = useMode();
  useImperativeHandle(ref, () => ({
    showLine: (line) => {
      // A tab that comes to the front has its size only a moment later.
      if (attached.current === undefined || (viewportOf(attached.current)?.clientHeight ?? 0) === 0) {
        return false;
      }
      const at = { line: line - 1, character: 0 };
      attached.current.editor.setSelections([{ start: at, end: at, direction: "none" }], {
        align: "center",
        preserveFocus: true,
      });
      return true;
    },
    lineAtTop: () => (attached.current === undefined ? (kept.read() ?? 1) : topLine(attached.current)),
    find: () => {
      if (attached.current !== undefined) {
        // Without the focus in the text first: it would come a frame later, and take it from the bar.
        openFind(attached.current);
      }
    },
    focus: () => {
      attached.current?.editor.focus({ preventScroll: true });
      return attached.current !== undefined;
    },
  }));
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the keys are pressed in the text in it
    <div
      {...CODE_KEYS}
      role="group"
      aria-label={path}
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col outline-none"
      onKeyDownCapture={(event) => {
        // The key that leaves other fields writes here. Of a selection, and of its bar to find something, this one is the end.
        const isInText = !(event.nativeEvent.composedPath()[0] instanceof HTMLInputElement);
        if (event.key === "Escape" && isInText && !hasSelection(attached.current)) {
          event.currentTarget.focus({ preventScroll: true });
        }
      }}
      onScrollCapture={() => {
        if (attached.current !== undefined) {
          kept.write(topLine(attached.current));
        }
      }}
      onBlur={({ nativeEvent }) => {
        // Its bar to find something takes the focus with it as it closes.
        if (nativeEvent.composedPath()[0] instanceof HTMLInputElement) {
          window.requestAnimationFrame(() => {
            if (document.activeElement === document.body) {
              attached.current?.editor.focus({ preventScroll: true });
            }
          });
        }
      }}
    >
      <EditProvider createEditor={create}>
        <Virtualizer
          className={cn(
            "min-h-0 flex-1 overflow-auto overscroll-y-contain outline-none",
            !wrap && "overscroll-x-contain",
          )}
        >
          <File
            key={begun.round}
            file={begun.file}
            edit
            editorOptions={{
              ownsVerticalViewport: true,
              onAttach: (editor, drawn) => {
                if (drawn instanceof VirtualizedFile) {
                  attached.current = { editor, drawn };
                  scrollToTop(attached.current, kept.read() ?? 1);
                  setIsAttached(true);
                  onReady?.();
                }
              },
              onChange: () => {
                const next = attached.current?.editor.getText();
                if (next !== undefined && next !== held.current) {
                  held.current = next;
                  tell.current(next);
                }
              },
            }}
            options={{
              theme: EDITOR_THEMES,
              themeType,
              disableFileHeader: true,
              overflow: wrap ? "wrap" : "scroll",
              unsafeCSS: `${editorCss}\n${EDITOR_COLORS}`,
            }}
          />
        </Virtualizer>
      </EditProvider>
    </div>
  );
}

/** The library has no other way to it than its key, pressed in its text. */
function openFind(attached: Attached): void {
  const text = viewportOf(attached)?.querySelector("diffs-container")?.shadowRoot?.querySelector('[role="textbox"]');
  for (const modifier of [{ metaKey: true }, { ctrlKey: true }]) {
    const event = new KeyboardEvent("keydown", {
      key: "f",
      code: "KeyF",
      bubbles: true,
      cancelable: true,
      composed: true,
      ...modifier,
    });
    text?.dispatchEvent(event);
    // On a Mac the other one is taken too: it goes one character on, and back into the text.
    if (event.defaultPrevented) {
      return;
    }
  }
}
