import { calledServer } from "@loft/client/connection/serverTitles";
import { LEVELS } from "@loft/client/equipment/equipment";
import { useText } from "@loft/client/queries/files";
import { useSkills } from "@loft/client/queries/lists";
import { skillFileUrl, useEditSkill, useRemoveSkill, useSkillFiles } from "@loft/client/queries/skills";
import { useEquipmentLists } from "@loft/client/queries/together";
import { describeSource, MANIFEST } from "@loft/domain/Skill";
import type { Skill, SkillFile, SkillName } from "@loft/domain/Skill";
import { ALL_ZONES } from "@loft/domain/Zones";
import { usePaneSize } from "@loft/plugin/client/view";
import { AppPage } from "@loft/ui/AppPage";
import { badgeVariants } from "@loft/ui/badge";
import { Button } from "@loft/ui/button";
import { Choice } from "@loft/ui/Choice";
import { MenuButton } from "@loft/ui/ContextMenu";
import { ConfirmDialog, DialogPresence, Modal, ModalView } from "@loft/ui/dialogs";
import { Failed, Note } from "@loft/ui/notes";
import { SidePane } from "@loft/ui/SidePane";
import { Tip } from "@loft/ui/Tip";
import { useUnsaved } from "@loft/ui/unsaved";
import { cn } from "@loft/ui/utils";
import { unheard } from "@loft/utils/answering";
import * as Effect from "effect/Effect";
import { CodeIcon, EllipsisIcon, MapPinIcon, PencilIcon, TextIcon, Trash2Icon } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import type { ReactNode } from "react";

import { LevelMenu, useLevelChoices } from "#/components/equipment/LevelMenu.tsx";
import { OpenedHead } from "#/components/frame/OpenedHead.tsx";
import { Missing } from "#/components/frame/PageTrouble.tsx";
import { useScopeLabel } from "#/components/settings/EntityScopeField.tsx";
import { Availability } from "#/components/skills/Availability.tsx";
import { FilesButton } from "#/components/skills/FilesButton.tsx";
import { removalWarning } from "#/components/skills/removal.ts";
import { Remarks } from "#/components/skills/SkillBrowser.tsx";
import { useSkillEdits } from "#/components/skills/skillEdits.ts";
import { versionText } from "#/components/skills/skillFiles.ts";
import { leveledOf, levelsIn } from "#/components/skills/skillLevel.ts";
import { SkillFiles, useFilesView } from "#/components/skills/SkillFiles.tsx";
import { sourceOf } from "#/components/skills/skillGroups.ts";
import { canBeRead, SkillText } from "#/components/skills/SkillText.tsx";
import { SourceDialog } from "#/components/skills/SourceDialog.tsx";
import { SourceMark } from "#/components/skills/SourceMark.tsx";

interface SkillViewProps {
  readonly name: SkillName;
  /** Whether it has all of a phone, and is no dialog. */
  readonly isPage?: boolean;
  /** To what is under it, or the list. */
  readonly onClose: () => void;
}

/** One skill: to read, and to change if somebody has written it here. */
export function SkillView({ name, isPage = false, onClose }: SkillViewProps) {
  const found = useSkills().find((one) => one.name === name);
  const lists = useEquipmentLists();
  const remove = useRemoveSkill();
  const [isRemoving, setIsRemoving] = useState(false);
  const [isRemoved, setIsRemoved] = useState(false);
  const [edits] = useSkillEdits(name);
  const [last, setLast] = useState(found);
  if (found !== undefined && found !== last) {
    setLast(found);
  }
  const close = useEffectEvent(onClose);
  useEffect(() => {
    // Not as the removal ends: whoever has gone on by then stays where they are.
    if (isRemoved) {
      close();
    }
  }, [isRemoved]);
  // What somebody writes stays, also where another window has removed the skill.
  const isWritten = edits !== undefined && !edits.isSaved && edits.texts.size > 0;
  const skill = found ?? (isWritten || isRemoved || remove.isPending ? last : undefined);
  const says = `There is no skill “${name}”`;
  if (skill === undefined) {
    return isPage ? (
      <Missing says={says} actions={[{ name: "All skills", onAct: onClose }]} />
    ) : (
      <Modal onClose={onClose}>
        <ModalView title={says} closing="Close" onClose={onClose} />
      </Modal>
    );
  }
  return (
    <Shown
      skill={skill}
      isPage={isPage}
      onClose={onClose}
      onRemove={() => {
        setIsRemoving(true);
      }}
    >
      <DialogPresence>
        {isRemoving && found !== undefined ? (
          <ConfirmDialog
            title={`Remove ${name}?`}
            description={removalWarning(lists, [name])}
            action="Remove"
            onConfirm={() =>
              Effect.map(remove.run([name]), () => {
                setIsRemoved(true);
              })
            }
            onClose={() => {
              setIsRemoving(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
    </Shown>
  );
}

/** What of a file is shown: as it is meant, or as it is written. */
const READINGS = [
  { id: "text", name: "Text", icon: TextIcon },
  { id: "source", name: "Source", icon: CodeIcon },
] as const;

interface ShownProps {
  readonly skill: Skill;
  readonly isPage: boolean;
  readonly onClose: () => void;
  readonly onRemove: () => void;
  /** Its dialogs, which belong to it. */
  readonly children: ReactNode;
}

function Shown({ skill, isPage, onClose, onRemove, children }: ShownProps) {
  const { name, source, current, newer, problem } = skill;
  const { data, error, isFetching } = useSkillFiles(name, current.digest);
  // Those before stay until the new ones are here. What is kept of a version may have been read just after the next came.
  const [read, setRead] = useState<{ readonly digest: string; readonly files: ReadonlyArray<SkillFile> }>();
  if (data !== undefined && !isFetching && (read?.digest !== current.digest || read.files !== data.current)) {
    setRead({ digest: current.digest, files: data.current });
  }
  const from = sourceOf(useSkills(), skill);
  const filesView = useFilesView();
  const paneSize = usePaneSize("skill-files");
  const levels = useLevelChoices();
  const level = levels.choiceOf(leveledOf(useEquipmentLists(), skill));
  const [asked, setAsked] = useState<"availability" | "newer">();
  const [selected, setSelected] = useState(MANIFEST);
  const [reading, setReading] = useState<"text" | "source">("text");
  const [body, setBody] = useState<HTMLDivElement | null>(null);
  const [height, setHeight] = useState(0);
  /** The dialog does not become lower under the pointer as something else is shown in it. */
  const hold = () => {
    setHeight(body?.offsetHeight ?? 0);
  };
  const writing = useWriting(skill, read);
  const files = writing?.files ?? read?.files ?? [];
  const file = files.find(({ path }) => path === selected) ?? files.find(({ path }) => path === MANIFEST) ?? files[0];
  const select = (path: string) => {
    hold();
    setSelected(path);
  };
  const closeAsked = () => {
    setAsked(undefined);
  };
  const changing =
    writing?.isWriting !== true
      ? undefined
      : {
          onAdd: (path: string) => {
            writing.change(path, "");
            select(path);
          },
          onRemove: (path: string) => {
            writing.change(path, null);
          },
        };

  const menu = (
    <MenuButton
      entries={[
        {
          label: "Change availability…",
          icon: MapPinIcon,
          onSelect: () => {
            setAsked("availability");
          },
        },
        "separator",
        source._tag !== "BuiltIn" && { label: "Remove…", icon: Trash2Icon, destructive: true, onSelect: onRemove },
      ]}
      render={<Button size="icon-sm" variant="ghost-muted" aria-label={`More for ${name}`} />}
    >
      <EllipsisIcon />
    </MenuButton>
  );
  const actions =
    writing?.isWriting === true ? (
      <>
        <Button variant="outline" size="sm" disabled={writing.isSaving} onClick={writing.discard}>
          Cancel
        </Button>
        <Button
          size="sm"
          disabled={!writing.isChanged}
          isBusy={writing.isSaving}
          onClick={() => {
            unheard(writing.save());
          }}
        >
          Save
        </Button>
        {!isPage && menu}
      </>
    ) : (
      <>
        {writing !== undefined && read !== undefined && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              hold();
              writing.begin();
            }}
          >
            <PencilIcon />
            Edit
          </Button>
        )}
        {menu}
      </>
    );
  const about = (
    <>
      <Where skill={skill} from={from?.name} />
      <span className="shrink-0">
        <LevelMenu
          choice={level}
          render={
            <button type="button" className={badgeVariants({ variant: "secondary" })}>
              {LEVELS[level.usual]}
            </button>
          }
        />
      </span>
      {newer !== null && from !== undefined && (
        <Button
          size="xs"
          variant="outline"
          aria-label="Newer version"
          onClick={() => {
            setAsked("newer");
          }}
        >
          {isPage ? "Newer" : "Newer version"}
        </Button>
      )}
    </>
  );
  const failed = error ?? writing?.error ?? levels.problem;
  const remarks = (problem !== null || current.notes.length > 0 || failed !== null) && (
    <div className="grid shrink-0 gap-2 px-3 pb-3 md:px-5">
      {problem !== null && <Note tone="warning">{problem}</Note>}
      <Remarks notes={current.notes} />
      <Failed error={failed} />
    </div>
  );
  const reader = file !== undefined && writing?.isWriting !== true && canBeRead(file) && (
    <Choice
      label="Show as"
      size="sm"
      className="shrink-0"
      options={isPage ? READINGS : READINGS.map(({ id, name: says }) => ({ id, name: says }))}
      value={reading}
      onChange={(next) => {
        hold();
        setReading(next);
      }}
    />
  );
  const text =
    file === undefined ? null : writing?.isWriting === true ? (
      <FileEditor
        key={file.path}
        file={file}
        changed={writing.texts.get(file.path) ?? undefined}
        isBusy={writing.isBusy}
        onChange={(next) => {
          writing.change(file.path, next);
        }}
      />
    ) : (
      <SkillText key={file.path} file={file} files={files} isSource={reading === "source"} onSelect={select} />
    );
  const dialogs = (
    <>
      <DialogPresence>
        {asked === "availability" ? (
          <Availability skill={skill} onClose={closeAsked} />
        ) : asked === "newer" && from !== undefined ? (
          <SourceDialog name={from.name} skills={from.skills} wanted={name} onClose={closeAsked} />
        ) : undefined}
      </DialogPresence>
      {children}
    </>
  );
  const hasFiles = files.length > 1 || changing !== undefined;
  const shownFiles = { files, current: file, view: filesView, onSelect: select, changing };

  if (isPage) {
    return (
      <AppPage
        name={`skill ${name}`}
        title={<h1 className="truncate">{name}</h1>}
        actions={<div className="flex items-center gap-1">{actions}</div>}
      >
        <div className="flex flex-1 flex-col">
          <div className="flex items-center gap-2 px-3 pb-3 text-sm text-muted-foreground">
            {about}
            <div className="ms-auto flex shrink-0 items-center gap-1.5">
              {reader}
              {hasFiles && <FilesButton {...shownFiles} />}
            </div>
          </div>
          {remarks}
          <div className="flex min-w-0 flex-1 flex-col border-t pt-3">
            {file !== undefined && file.path !== MANIFEST && (
              <p className="truncate px-3 pb-2 text-sm text-faint-foreground">{file.path}</p>
            )}
            {text}
          </div>
        </div>
        {dialogs}
      </AppPage>
    );
  }
  return (
    <Modal
      className={cn("sm:max-h-[min(100%,54rem)]", files.length > 1 ? "sm:max-w-5xl" : "sm:max-w-3xl")}
      onClose={onClose}
    >
      <OpenedHead
        mark={<SourceMark kind={source._tag} />}
        title={name}
        end={
          <>
            {reader}
            {actions}
          </>
        }
      >
        {about}
      </OpenedHead>
      {remarks}
      <div
        ref={setBody}
        className="flex min-h-0 border-t"
        style={{ minHeight: `min(${height}px, 45rem, 100dvh - 8rem)` }}
      >
        {hasFiles && (
          <SidePane label="Width of the file tree" side="start" size={paneSize} usual={232}>
            <SkillFiles {...shownFiles} />
          </SidePane>
        )}
        <div
          key={file?.path}
          tabIndex={-1}
          className="flex min-w-0 flex-1 flex-col overflow-y-auto overscroll-y-contain py-4 outline-none"
        >
          {text}
        </div>
      </div>
      {dialogs}
    </Modal>
  );
}

/** Where it is from, and where agents can use it if that is not everywhere. */
function Where({ skill, from }: { readonly skill: Skill; readonly from: string | undefined }) {
  const { source, current } = skill;
  const lists = useEquipmentLists();
  const elsewhere = useElsewhere(skill);
  const levels = levelsIn(lists, skill).elsewhere;
  const whole = source._tag === "Own" ? "Yours" : describeSource(source, calledServer);
  return (
    <Tip says={[whole, ...elsewhere, ...levels, versionText(current)].join(" · ")}>
      <span className="min-w-8 shrink-[3] truncate">{[from ?? whole, ...elsewhere, ...levels].join(" · ")}</span>
    </Tip>
  );
}

/** Where agents can use a skill, in words; nothing of one that they can use in all zones. */
export function useElsewhere(skill: Skill): ReadonlyArray<string> {
  const scopeLabel = useScopeLabel();
  return skill.projectId === undefined && (skill.zones ?? ALL_ZONES)._tag === "All" ? [] : [scopeLabel(skill)];
}

interface ReadFiles {
  readonly digest: string;
  readonly files: ReadonlyArray<SkillFile>;
}

/** What somebody changes in one of their own; nothing for any other. */
function useWriting({ name, source, current }: Skill, read: ReadFiles | undefined) {
  const edit = useEditSkill(name);
  const [edits, setEdits] = useSkillEdits(name);
  const digest = read?.digest ?? current.digest;
  const files = read?.files ?? [];
  // It is the same version as before if nothing was another in the end.
  const isOver = edits?.isSaved === true && (edits.of !== digest || (!edit.isPending && current.digest === edits.of));
  const texts = (isOver ? undefined : edits?.texts) ?? new Map<string, string | null>();
  const isWriting = edits !== undefined && !isOver;
  const isChanged = edits !== undefined && !edits.isSaved && edits.texts.size > 0;
  const discard = () => {
    edit.reset();
    setEdits(undefined);
  };
  const forget = useEffectEvent(() => {
    setEdits(undefined);
  });
  useEffect(() => {
    // That version may come back, and is without them then.
    if (isOver) {
      forget();
    }
  }, [isOver]);
  const leave = useEffectEvent(() => {
    if (!isChanged) {
      setEdits(undefined);
    }
  });
  useEffect(
    () => () => {
      leave();
    },
    [],
  );
  const save = (): Promise<boolean> =>
    edits === undefined
      ? Promise.resolve(true)
      : edit.mutateAsync({ digest: edits.of, changes: [...texts].map(([path, text]) => ({ path, text })) }).then(
          () => {
            setEdits({ ...edits, isSaved: true });
            return true;
          },
          () => false,
        );
  useUnsaved(isChanged, { name, isUnsaved: () => isChanged, canBeSaved: () => true, save, discard });
  if (source._tag !== "Own") {
    return undefined;
  }
  const added = [...texts.keys()].filter((path) => !files.some((file) => file.path === path));
  return {
    files: [...files, ...added.map((path): SkillFile => ({ path, size: 0, isExecutable: false, digest: "" }))].filter(
      ({ path }) => texts.get(path) !== null,
    ),
    texts,
    isWriting,
    isChanged,
    isSaving: edit.isPending,
    // What is written is a change to what is in sight, and no other version.
    isBusy: edit.isPending || edits?.isSaved === true || (digest !== current.digest && !isChanged),
    error: edit.error,
    begin: () => {
      setEdits({ of: digest, texts: new Map(), isSaved: false });
    },
    change: (path: string, text: string | null) => {
      const others = [...texts].filter(([one]) => one !== path);
      // One that was only added here is gone with that.
      const isNothing = text === null && added.includes(path);
      setEdits({
        of: isChanged ? edits.of : digest,
        texts: new Map(isNothing ? others : [...others, [path, text]]),
        isSaved: false,
      });
    },
    save,
    discard,
  };
}

interface FileEditorProps {
  readonly file: SkillFile;
  readonly changed: string | undefined;
  /** Whether it is just saved as it is, or read again. */
  readonly isBusy: boolean;
  readonly onChange: (text: string) => void;
}

function FileEditor({ file, changed, isBusy, onChange }: FileEditorProps) {
  const isNew = file.digest === "";
  const kept = useText(skillFileUrl(file), 0, !isNew);
  const [last, setLast] = useState(changed);
  // What was just saved comes back as another file, whose text is the one that is there.
  const text = changed ?? (isNew ? "" : kept.isPending ? last : kept.data);
  if (typeof text === "string" && text !== last) {
    setLast(text);
  }
  return typeof text === "string" ? (
    <textarea
      aria-label={`Text of ${file.path}`}
      spellCheck={false}
      readOnly={isBusy || (changed === undefined && !isNew && kept.isPending)}
      className="field-sizing-content min-h-80 w-full flex-1 resize-none bg-transparent px-3 font-mono text-(length:--font-size-code,var(--text-xs)) leading-relaxed outline-none md:px-6"
      value={text}
      onChange={({ currentTarget }) => {
        onChange(currentTarget.value);
      }}
    />
  ) : (
    <p className="m-auto p-6 text-xs text-muted-foreground">
      {kept.error?.message ?? (kept.data === null ? "This isn't a text file." : "")}
    </p>
  );
}
