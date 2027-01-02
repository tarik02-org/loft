import { calledServer } from "@loft/client/connection/serverTitles";
import { equipmentAt, levelsOf } from "@loft/client/equipment/equipment";
import { useText } from "@loft/client/queries/files";
import { useSkills } from "@loft/client/queries/lists";
import { skillFileUrl, useEditSkill, useRemoveSkill, useSkillFiles } from "@loft/client/queries/skills";
import { useEquipmentLists } from "@loft/client/queries/together";
import { describeSource, MANIFEST } from "@loft/domain/Skill";
import type { Skill, SkillFile, SkillName } from "@loft/domain/Skill";
import { ALL_ZONES } from "@loft/domain/Zones";
import { AppPage } from "@loft/ui/AppPage";
import { Button } from "@loft/ui/button";
import { Choice } from "@loft/ui/Choice";
import { MenuButton } from "@loft/ui/ContextMenu";
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@loft/ui/dialog";
import { ConfirmDialog, DialogPresence, Modal, ModalView } from "@loft/ui/dialogs";
import { Failed, Note } from "@loft/ui/notes";
import { Tip } from "@loft/ui/Tip";
import { useUnsaved } from "@loft/ui/unsaved";
import { cn } from "@loft/ui/utils";
import { unheard } from "@loft/utils/answering";
import * as Effect from "effect/Effect";
import { EllipsisIcon, MapPinIcon, PencilIcon, Trash2Icon } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import type { ReactNode } from "react";

import { EquipmentLevel } from "#/components/equipment/EquipmentLevel.tsx";
import { Missing } from "#/components/frame/PageTrouble.tsx";
import { useScopeLabel } from "#/components/settings/EntityScopeField.tsx";
import { Availability } from "#/components/skills/Availability.tsx";
import { FilesButton } from "#/components/skills/FilesButton.tsx";
import { removalWarning } from "#/components/skills/removal.ts";
import { Remarks } from "#/components/skills/SkillBrowser.tsx";
import { useSkillEdits } from "#/components/skills/skillEdits.ts";
import { versionText } from "#/components/skills/skillFiles.ts";
import { SkillFiles } from "#/components/skills/SkillFiles.tsx";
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
  { id: "text", name: "Text" },
  { id: "source", name: "Source" },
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

  const actions = (
    <>
      {writing?.isWriting === false && read !== undefined && (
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
    </>
  );
  const saving = writing?.isWriting === true && (
    <>
      <Button variant="outline" size={isPage ? "sm" : "default"} disabled={writing.isSaving} onClick={writing.discard}>
        Cancel
      </Button>
      <Button
        size={isPage ? "sm" : "default"}
        disabled={!writing.isChanged}
        isBusy={writing.isSaving}
        onClick={() => {
          unheard(writing.save());
        }}
      >
        Save
      </Button>
    </>
  );
  const about = (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-muted-foreground max-md:text-sm">
      <Where skill={skill} from={from?.name} />
      <EquipmentLevel page="skills" row={name} isAlone />
      {newer !== null && from !== undefined && (
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            setAsked("newer");
          }}
        >
          Newer version
        </Button>
      )}
    </div>
  );
  const remarks = (problem !== null || current.notes.length > 0 || error !== null) && (
    <div className="grid gap-2">
      {problem !== null && <Note tone="warning">{problem}</Note>}
      <Remarks notes={current.notes} />
      <Failed error={error} />
    </div>
  );
  const reader = file !== undefined && writing?.isWriting !== true && canBeRead(file) && (
    <Choice
      label="Show as"
      size="sm"
      options={READINGS}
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
  const failed = writing?.error !== undefined && writing.error !== null && <Failed error={writing.error} />;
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

  if (isPage) {
    return (
      <AppPage
        name={`skill ${name}`}
        title={<h1 className="truncate">{name}</h1>}
        actions={<div className="flex items-center gap-1">{saving === false ? actions : saving}</div>}
      >
        <div className="flex flex-1 flex-col gap-3">
          <p className="px-3 text-base wrap-anywhere">{current.description}</p>
          <div className="grid gap-3 px-3">
            {about}
            {remarks}
            {failed}
            <div className="flex items-center gap-2 empty:hidden">
              {reader}
              {hasFiles && <FilesButton files={files} current={file} onSelect={select} changing={changing} />}
            </div>
          </div>
          {hasFiles && file !== undefined && file.path !== MANIFEST && (
            <p className="truncate px-3 text-sm text-muted-foreground">{file.path}</p>
          )}
          <div className="flex min-w-0 flex-1 flex-col border-t pt-3">{text}</div>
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
      <DialogHeader className="shrink-0 gap-1.5 pb-4">
        <div className="flex items-start gap-2">
          <DialogTitle className="min-w-0 flex-1">{name}</DialogTitle>
          <div className="-my-0.5 me-6 flex shrink-0 items-center gap-1 closes-left:me-0">{actions}</div>
        </div>
        <DialogDescription className="max-w-prose text-pretty">{current.description}</DialogDescription>
        <div className="flex items-end gap-3 pt-1">
          <div className="min-w-0 flex-1">{about}</div>
          {reader}
        </div>
        {remarks}
      </DialogHeader>
      <div
        ref={setBody}
        className="flex min-h-0 border-t"
        style={{ minHeight: `min(${height}px, 41rem, 100dvh - 17rem)` }}
      >
        {hasFiles && (
          <div className="w-56 shrink-0 overflow-y-auto overscroll-y-contain border-e p-2">
            <SkillFiles files={files} current={file} onSelect={select} changing={changing} />
          </div>
        )}
        <div
          key={file?.path}
          tabIndex={-1}
          className="flex min-w-0 flex-1 flex-col overflow-y-auto overscroll-y-contain py-4 outline-none"
        >
          {text}
        </div>
      </div>
      {saving !== false && (
        <DialogFooter className="shrink-0 items-center">
          <div className="min-w-0 flex-1">{failed}</div>
          {saving}
        </DialogFooter>
      )}
      {dialogs}
    </Modal>
  );
}

/** Where it is from, and where agents can use it if that is not everywhere. */
function Where({ skill, from }: { readonly skill: Skill; readonly from: string | undefined }) {
  const { name, source, current } = skill;
  const lists = useEquipmentLists();
  const elsewhere = useElsewhere(skill);
  const instance = equipmentAt(lists.equipment, "skills", name);
  const levels = instance === undefined ? [] : levelsOf(lists, instance).elsewhere;
  const whole = source._tag === "Own" ? "Yours" : describeSource(source, calledServer);
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <SourceMark kind={source._tag} className="size-3.5 text-icon-muted" />
      <Tip says={`${whole} · ${versionText(current)}`}>
        <span className="min-w-0 wrap-anywhere">{[from ?? whole, ...elsewhere, ...levels].join(" · ")}</span>
      </Tip>
    </span>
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
      setEdits({ of: isChanged ? edits.of : digest, texts: new Map([...texts, [path, text]]), isSaved: false });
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
