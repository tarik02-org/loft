import { unheard } from "@loft/utils/answering";
import { useText } from "@loft/client/queries/files";
import { skillFileUrl, useEditSkill, useSkillFiles } from "@loft/client/queries/skills";
import { MANIFEST, describeSource } from "@loft/domain/Skill";
import type { Skill, SkillFile } from "@loft/domain/Skill";
import { Button } from "@loft/ui/button";
import { Modal, ModalView } from "@loft/ui/dialogs";
import { Input } from "@loft/ui/input";
import { useUnsaved } from "@loft/ui/unsaved";
import { FilePlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { Remarks, SkillBrowser } from "#/components/settings/skills/SkillBrowser.tsx";
import { versionText } from "#/components/settings/skills/skillFiles.ts";
import { calledServer } from "@loft/client/connection/serverTitles";

interface SkillDialogProps {
  readonly skill: Skill;
  readonly onClose: () => void;
}

/** What a skill has in it. One that was written here is changed here too. */
export function SkillDialog({ skill, onClose }: SkillDialogProps) {
  const { name, source, current } = skill;
  const files = useSkillFiles(name, current.digest);
  const isOwn = source._tag === "Own";
  return (
    <Modal className="sm:max-w-4xl" onClose={onClose}>
      {files.data !== undefined && isOwn ? (
        <Editing key={current.digest} skill={skill} files={files.data.current} onClose={onClose} />
      ) : (
        <ModalView
          title={name}
          description={current.description}
          className="gap-3"
          error={files.error}
          closing="Done"
          onClose={onClose}
        >
          <p className="text-xs text-muted-foreground">
            {describeSource(source, calledServer)} · {versionText(current)}
          </p>
          <Remarks notes={current.notes} />
          {files.data !== undefined && <SkillBrowser files={files.data.current} className="h-[28rem]" />}
        </ModalView>
      )}
    </Modal>
  );
}

interface EditingProps extends SkillDialogProps {
  readonly files: ReadonlyArray<SkillFile>;
}

function Editing({ skill: { name, current }, files, onClose }: EditingProps) {
  const edit = useEditSkill(name);
  const [changes, setChanges] = useState<ReadonlyMap<string, string | null>>(new Map());
  const [adding, setAdding] = useState("");
  const change = (path: string, text: string | null) => {
    setChanges(new Map([...changes, [path, text]]));
  };
  const added = [...changes.keys()].filter((path) => !files.some((file) => file.path === path));
  const shown = [
    ...files,
    ...added.map((path): SkillFile => ({ path, size: 0, isExecutable: false, digest: "" })),
  ].filter(({ path }) => changes.get(path) !== null);
  const path = adding.trim().replace(/^\/+/, "");
  const add = () => {
    if (path !== "" && !shown.some((file) => file.path === path)) {
      change(path, "");
      setAdding("");
    }
  };
  const save = (): Promise<boolean> =>
    edit.mutateAsync({ digest: current.digest, changes: [...changes].map(([at, text]) => ({ path: at, text })) }).then(
      () => {
        setChanges(new Map());
        onClose();
        return true;
      },
      () => false,
    );
  useUnsaved(changes.size > 0, {
    name,
    isUnsaved: () => !edit.isPending,
    canBeSaved: () => true,
    save,
    discard: () => {
      setChanges(new Map());
    },
  });
  return (
    <ModalView
      title={name}
      description={current.description}
      className="gap-3"
      error={edit.error}
      closing={changes.size === 0 ? "Done" : "Cancel"}
      actions={
        <Button
          isBusy={edit.isPending}
          disabled={changes.size === 0}
          onClick={() => {
            unheard(save());
          }}
        >
          Save
        </Button>
      }
      onClose={onClose}
    >
      <Remarks notes={current.notes} />
      <SkillBrowser
        files={shown}
        className="h-[28rem]"
        instead={(file) => (
          <FileEditor
            key={file.path}
            file={file}
            changed={changes.get(file.path) ?? undefined}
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
      <div className="flex max-w-sm gap-2">
        <Input
          aria-label="Path of a new file"
          placeholder="scripts/run.sh"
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
        <Button variant="outline" disabled={path === ""} onClick={add}>
          <FilePlusIcon />
          Add file
        </Button>
      </div>
    </ModalView>
  );
}

interface FileEditorProps {
  readonly file: SkillFile;
  readonly changed: string | undefined;
  readonly onChange: (text: string) => void;
  readonly onRemove: (() => void) | undefined;
}

function FileEditor({ file, changed, onChange, onRemove }: FileEditorProps) {
  const isNew = file.digest === "";
  const kept = useText(skillFileUrl(file), 0, !isNew);
  const text = changed ?? (isNew ? "" : kept.data);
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
