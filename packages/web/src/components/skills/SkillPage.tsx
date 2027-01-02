import { calledServer } from "@loft/client/connection/serverTitles";
import { equipmentAt, levelsOf } from "@loft/client/equipment/equipment";
import { useText } from "@loft/client/queries/files";
import { useSkills } from "@loft/client/queries/lists";
import { skillFileUrl, useEditSkill, useRemoveSkill, useSkillFiles } from "@loft/client/queries/skills";
import { useEquipmentLists } from "@loft/client/queries/together";
import { describeSource, MANIFEST } from "@loft/domain/Skill";
import type { Skill, SkillFile } from "@loft/domain/Skill";
import { AppPage } from "@loft/ui/AppPage";
import { Button } from "@loft/ui/button";
import { MenuButton } from "@loft/ui/ContextMenu";
import { ConfirmDialog, DialogPresence } from "@loft/ui/dialogs";
import { Input } from "@loft/ui/input";
import { Failed, Note } from "@loft/ui/notes";
import { useUnsaved } from "@loft/ui/unsaved";
import { unheard } from "@loft/utils/answering";
import { Link, Navigate, useNavigate } from "@tanstack/react-router";
import * as Effect from "effect/Effect";
import { EllipsisIcon, FilePlusIcon, MapPinIcon, Trash2Icon } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import { EquipmentLevel } from "#/components/equipment/EquipmentLevel.tsx";
import { Missing } from "#/components/frame/PageTrouble.tsx";
import { toSettings } from "#/components/frame/SettingsLink.tsx";
import { useScopeLabel } from "#/components/settings/EntityScopeField.tsx";
import { Availability } from "#/components/skills/Availability.tsx";
import { removalWarning } from "#/components/skills/removal.ts";
import { Remarks, SkillBrowser } from "#/components/skills/SkillBrowser.tsx";
import { SourceDialog } from "#/components/skills/SourceDialog.tsx";
import { versionText } from "#/components/skills/skillFiles.ts";
import { sourceOf } from "#/components/skills/skillRows.ts";

const LIST = { to: "/skills", search: toSettings(undefined) } as const;

/** One skill, by the name that its address has. */
export function SkillPage({ name }: { readonly name: string }) {
  const found = useSkills().find((one) => one.name === name);
  const lists = useEquipmentLists();
  const remove = useRemoveSkill();
  const navigate = useNavigate();
  const [isRemoving, setIsRemoving] = useState(false);
  const [isRemoved, setIsRemoved] = useState(false);
  const [changes, setChanges] = useState<Changes>();
  const [last, setLast] = useState(found);
  if (found !== undefined && found !== last) {
    setLast(found);
  }
  // What somebody writes stays, also where another window has removed the skill.
  const skill = found ?? (changes?.isSaved === false && !remove.isPending ? last : undefined);
  if (isRemoved) {
    return <Navigate {...LIST} replace />;
  }
  return (
    <>
      {skill !== undefined ? (
        <Shown
          skill={skill}
          changes={changes}
          onChanges={setChanges}
          onRemove={() => {
            setIsRemoving(true);
          }}
        />
      ) : (
        // Who removes it is on their way to the list.
        !remove.isPending && (
          <Missing
            says={`There is no skill “${name}”`}
            actions={[
              {
                name: "All skills",
                onAct: () => {
                  void navigate({ ...LIST, replace: true });
                },
              },
            ]}
          />
        )
      )}
      <DialogPresence>
        {skill !== undefined && isRemoving ? (
          <ConfirmDialog
            title={`Remove ${skill.name}?`}
            description={removalWarning(lists, [skill.name])}
            action="Remove"
            onConfirm={() =>
              Effect.map(remove.run([skill.name]), () => {
                setIsRemoved(true);
              })
            }
            onClose={() => {
              setIsRemoving(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
    </>
  );
}

interface ChangesProps {
  readonly skill: Skill;
  readonly changes: Changes | undefined;
  readonly onChanges: (changes: Changes | undefined) => void;
}

interface ShownProps extends ChangesProps {
  readonly onRemove: () => void;
}

function Shown({ skill, changes, onChanges, onRemove }: ShownProps) {
  const { name, source, current, newer, problem } = skill;
  const lists = useEquipmentLists();
  const from = sourceOf(useSkills(), skill);
  const { data, error, isFetching } = useSkillFiles(name, current.digest);
  // Those before stay until the new ones are here. What is kept of a version may have been read just after the next came.
  const [read, setRead] = useState<{ readonly digest: string; readonly files: ReadonlyArray<SkillFile> }>();
  if (data !== undefined && !isFetching && (read?.digest !== current.digest || read.files !== data.current)) {
    setRead({ digest: current.digest, files: data.current });
  }
  const scopeLabel = useScopeLabel();
  const [asked, setAsked] = useState<"availability" | "newer">();
  const close = () => {
    setAsked(undefined);
  };
  const instance = equipmentAt(lists.equipment, "skills", name);
  const facts = [
    scopeLabel(skill),
    describeSource(source, calledServer),
    versionText(current),
    ...(instance === undefined ? [] : levelsOf(lists, instance).elsewhere),
  ];
  return (
    <AppPage
      title={
        <div className="flex min-w-0 items-center gap-2">
          <Link {...LIST} className="text-muted-foreground hover:text-foreground max-md:hidden">
            Skills
          </Link>
          <span className="text-icon-muted max-md:hidden">/</span>
          <h1 className="truncate">{name}</h1>
        </div>
      }
      actions={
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
            source._tag !== "BuiltIn" && {
              label: "Remove…",
              icon: Trash2Icon,
              destructive: true,
              onSelect: onRemove,
            },
          ]}
          render={<Button size="icon-xs" variant="ghost-muted" aria-label={`More for ${name}`} />}
        >
          <EllipsisIcon />
        </MenuButton>
      }
    >
      <div className="flex flex-1 flex-col gap-3">
        <p className="text-sm wrap-anywhere">{current.description}</p>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground max-md:text-sm">
          <span className="min-w-0 wrap-anywhere">{facts.join(" · ")}</span>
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
        {problem !== null && <Note tone="warning">{problem}</Note>}
        <Remarks notes={current.notes} />
        <Failed error={error} />
        {read !== undefined &&
          (source._tag === "Own" ? (
            <Editing skill={skill} changes={changes} onChanges={onChanges} files={read.files} digest={read.digest} />
          ) : (
            <SkillBrowser files={read.files} className={BROWSER} />
          ))}
      </div>
      <DialogPresence>
        {asked === "availability" ? (
          <Availability skill={skill} onClose={close} />
        ) : asked === "newer" && from !== undefined ? (
          <SourceDialog name={from.group.name} skills={from.skills} wanted={name} onClose={close} />
        ) : undefined}
      </DialogPresence>
    </AppPage>
  );
}

/** As high as the page leaves it room, and scrolled by itself. */
const BROWSER = "h-auto min-h-112 flex-1 basis-0";

interface Changes {
  /** The version that they are made to. */
  readonly of: string;
  /** By the paths of the files; `null` for one that is removed. */
  readonly texts: ReadonlyMap<string, string | null>;
  /** They stay in sight until the files are read again. */
  readonly isSaved: boolean;
}

interface EditingProps extends ChangesProps {
  readonly files: ReadonlyArray<SkillFile>;
  /** The version that these are of, which may still be the one before. */
  readonly digest: string;
}

/** One that was written here is changed here too. */
function Editing({ skill: { name, current }, changes, onChanges, files, digest }: EditingProps) {
  const edit = useEditSkill(name);
  const [adding, setAdding] = useState("");
  const isOver = changes?.isSaved === true && changes.of !== digest;
  const forget = useEffectEvent(() => {
    onChanges(undefined);
  });
  useEffect(() => {
    // That version may come back, and is without them then.
    if (isOver) {
      forget();
    }
  }, [isOver]);
  const texts = (isOver ? undefined : changes?.texts) ?? new Map<string, string | null>();
  const isChanged = changes !== undefined && !changes.isSaved;
  // What is written is a change to what is in sight, and no other version.
  const isBusy = edit.isPending || (digest !== current.digest && !isChanged);
  const change = (path: string, text: string | null) => {
    onChanges({
      of: isChanged ? changes.of : digest,
      texts: new Map([...texts, [path, text]]),
      isSaved: false,
    });
  };
  const discard = () => {
    edit.reset();
    onChanges(undefined);
  };
  const added = [...texts.keys()].filter((path) => !files.some((file) => file.path === path));
  const shown = [
    ...files,
    ...added.map((path): SkillFile => ({ path, size: 0, isExecutable: false, digest: "" })),
  ].filter(({ path }) => texts.get(path) !== null);
  const path = adding.trim().replace(/^\/+/, "");
  const add = () => {
    if (path !== "" && !isBusy && !shown.some((file) => file.path === path)) {
      change(path, "");
      setAdding("");
    }
  };
  const save = (): Promise<boolean> =>
    changes === undefined
      ? Promise.resolve(true)
      : edit.mutateAsync({ digest: changes.of, changes: [...texts].map(([at, text]) => ({ path: at, text })) }).then(
          () => {
            onChanges({ ...changes, isSaved: true });
            return true;
          },
          () => false,
        );
  useUnsaved(isChanged, {
    name,
    isUnsaved: () => isChanged,
    canBeSaved: () => true,
    save,
    discard,
  });
  return (
    <>
      <SkillBrowser
        files={shown}
        className={BROWSER}
        instead={(file) => (
          <FileEditor
            key={file.path}
            file={file}
            changed={texts.get(file.path) ?? undefined}
            isBusy={isBusy}
            onChange={(text) => {
              change(file.path, text);
            }}
            onRemove={
              file.path === MANIFEST
                ? undefined
                : () => {
                    change(file.path, null);
                  }
            }
          />
        )}
      />
      <Failed error={edit.error} />
      <div className="flex flex-wrap gap-2">
        <Input
          aria-label="Path of a new file"
          placeholder="scripts/run.sh"
          className="max-w-60 min-w-0 flex-1"
          value={adding}
          onChange={({ currentTarget }) => {
            setAdding(currentTarget.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              add();
            }
          }}
        />
        <Button variant="outline" disabled={path === "" || isBusy} onClick={add}>
          <FilePlusIcon />
          Add file
        </Button>
        {isChanged && (
          <div className="ms-auto flex gap-2">
            <Button variant="outline" disabled={edit.isPending} onClick={discard}>
              Cancel
            </Button>
            <Button
              isBusy={edit.isPending}
              onClick={() => {
                unheard(save());
              }}
            >
              Save
            </Button>
          </div>
        )}
      </div>
    </>
  );
}

interface FileEditorProps {
  readonly file: SkillFile;
  readonly changed: string | undefined;
  /** Whether it is just saved as it is, or read again. */
  readonly isBusy: boolean;
  readonly onChange: (text: string) => void;
  readonly onRemove: (() => void) | undefined;
}

function FileEditor({ file, changed, isBusy, onChange, onRemove }: FileEditorProps) {
  const isNew = file.digest === "";
  const kept = useText(skillFileUrl(file), 0, !isNew);
  const [last, setLast] = useState(changed);
  // What was just saved comes back as another file, whose text is the one that is there.
  const text = changed ?? (isNew ? "" : kept.isPending ? last : kept.data);
  if (typeof text === "string" && text !== last) {
    setLast(text);
  }
  return (
    <>
      <div className="flex h-9 shrink-0 items-center gap-2 border-b ps-3 pe-1.5">
        <span className="min-w-0 flex-1 truncate font-mono text-xs">{file.path}</span>
        {onRemove !== undefined && (
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={`Remove ${file.path}`}
            title="Remove"
            disabled={isBusy}
            onClick={onRemove}
          >
            <Trash2Icon />
          </Button>
        )}
      </div>
      {typeof text === "string" ? (
        <textarea
          aria-label={`Text of ${file.path}`}
          spellCheck={false}
          readOnly={isBusy || (changed === undefined && !isNew && kept.isPending)}
          className="min-h-0 w-full flex-1 resize-none bg-transparent px-3 py-2 font-mono text-(length:--font-size-code,var(--text-xs)) leading-relaxed outline-none"
          value={text}
          onChange={({ currentTarget }) => {
            onChange(currentTarget.value);
          }}
        />
      ) : (
        <p className="m-auto p-6 text-xs text-muted-foreground">
          {kept.error?.message ?? (kept.data === null ? "This isn't a text file." : "")}
        </p>
      )}
    </>
  );
}
