import { EntityScope } from "@loft/domain/EntityScope";
import { NEW_LOGIN, NEW_PRIVATE_KEY, NEW_TOKEN } from "@loft/plugin/client/credentialEntered";
import { foundAt, uploadSkills, useSkillServers, useWriteSkill } from "@loft/client/queries/skills";
import type { CredentialRef } from "@loft/domain/Credential";
import type { McpServerName } from "@loft/domain/McpServer";
import { MAX_DESCRIPTION, SKILL_NAME, SkillName } from "@loft/domain/Skill";
import { useCredentialField } from "@loft/plugin/kit/CredentialField";
import { FormDraft } from "@loft/plugin/kit/FormDraft";
import type { KeptForm } from "@loft/plugin/kit/FormDraft";
import { Tip } from "@loft/ui/Tip";
import { Button } from "@loft/ui/button";
import { Modal, ModalForm } from "@loft/ui/dialogs";
import { Field, Labeled, OneOf, text } from "@loft/ui/fields";
import { Textarea } from "@loft/ui/textarea";
import type { Reason } from "@loft/utils/Reason";
import { notDone } from "@loft/plugin/client/NotDone";
import * as Effect from "effect/Effect";
import * as Plural from "@loft/utils/Plural";
import * as Schema from "effect/Schema";
import { FileArchiveIcon, FolderIcon } from "lucide-react";
import { useRef, useState } from "react";

import { EntityScopeField } from "#/components/settings/EntityScopeField.tsx";
import { RepositoryPickers } from "#/components/settings/skills/RepositoryPickers.tsx";
import { CHOICE_DIALOG, SkillChoice } from "#/components/settings/skills/SkillChoice.tsx";
import { packed, repositoryIn, repositoryName } from "#/components/settings/skills/skillFiles.ts";
import { useRepositoryChoice } from "#/components/settings/skills/useRepositoryChoice.ts";
import { useSkillChoice } from "#/components/settings/skills/useSkillChoice.ts";
import type { Found } from "#/components/settings/skills/useSkillChoice.ts";
import { calledServer } from "@loft/client/connection/serverTitles";

const decodeSkillName = Schema.decodeSync(SkillName);
const isScope = Schema.is(EntityScope);

type From = "repository" | "server" | "upload" | "write";

const DESCRIPTIONS = {
  repository: "You'll see what is there before anything is imported.",
  server: "You'll see what is there before anything is imported.",
  upload: "A folder with a SKILL.md, or a zip archive with one or more of them. You'll see what is in it first.",
  write: "Instructions for one kind of task. You can add more files later.",
} as const;

interface AddSkillsDialogProps {
  /** What one that is written here is kept by until it is saved. */
  readonly draftId?: string;
  readonly onClose: () => void;
}

export function AddSkillsDialog({ draftId, onClose }: AddSkillsDialogProps) {
  const { state, found, back, close, choose } = useSkillChoice(onClose);
  const offer = state._tag === "Reviewing" || state._tag === "Choosing" ? state.offer : undefined;
  return (
    <Modal className={offer === undefined ? "sm:max-w-xl" : CHOICE_DIALOG} onClose={close}>
      {offer === undefined ? (
        <FormDraft kind="skill" id={draftId}>
          {(kept) => <Source kept={kept} onFound={found} onClose={close} />}
        </FormDraft>
      ) : (
        <SkillChoice
          offer={offer.found}
          place={offer.place}
          isBusy={state._tag === "Choosing"}
          error={state._tag === "Reviewing" ? state.error : null}
          closing="Back"
          onChoose={(wanted) => {
            choose(offer, wanted);
          }}
          onClose={back}
        />
      )}
    </Modal>
  );
}

interface SourceProps {
  readonly kept: KeptForm | undefined;
  readonly onFound: (found: Found) => void;
  readonly onClose: () => void;
}

/** Where to look, or what to write. */
function Source({ kept, onFound, onClose }: SourceProps) {
  const filled = kept?.fields ?? {};
  const servers = useSkillServers();
  const write = useWriteSkill();
  const [scope, setScope] = useState<EntityScope>(() => (isScope(kept?.chosen) ? kept.chosen : {}));
  const [from, setFrom] = useState<From>(filled["instructions"] === undefined ? "repository" : "write");
  const [address, setAddress] = useState("");
  const { url } = repositoryIn(address.trim());
  const credential = useCredentialField({
    label: "Credential",
    none: "None",
    kinds: ["secret", "login", "ssh", "oauth"],
    ways: [NEW_TOKEN, NEW_LOGIN, NEW_PRIVATE_KEY],
    name: `${repositoryName(url) || "skills"}-skills`,
    purpose: `Reads skills from ${url}`,
  });
  const repository = useRepositoryChoice(address, credential.choice);
  const [server, setServer] = useState<McpServerName>();
  const [files, setFiles] = useState<ReadonlyArray<File>>([]);
  const kinds: ReadonlyArray<{ readonly id: From; readonly name: string }> = [
    { id: "repository", name: "Git repository" },
    ...(servers.length === 0 ? [] : [{ id: "server" as const, name: "MCP server" }]),
    { id: "upload", name: "Upload" },
    { id: "write", name: "Write it here" },
  ];

  const submit = (form: FormData): Effect.Effect<void, Reason> => {
    switch (from) {
      case "repository": {
        const lookWith = (chosen: CredentialRef | null) => foundAt({ ...repository.place, credential: chosen });
        const looked = credential.save<Found>(
          form,
          (chosen, isNew) => Effect.map(lookWith(chosen), (seen) => ({ ...seen, made: isNew ? chosen : undefined })),
          () => lookWith(null),
        );
        return Effect.map(looked, onFound);
      }
      case "server":
        return server === undefined
          ? notDone("Choose an MCP server")
          : Effect.map(foundAt({ _tag: "Server", server }), onFound);
      case "upload": {
        const [first] = files;
        if (first === undefined) {
          return notDone("Choose a folder or an archive");
        }
        const isArchive = files.length === 1 && first.webkitRelativePath === "";
        return (isArchive ? Effect.succeed(first) : packed(files)).pipe(
          Effect.flatMap(uploadSkills),
          Effect.map((found) => {
            onFound({ found });
          }),
        );
      }
      case "write":
        return write
          .run({
            ...scope,
            name: decodeSkillName(text(form, "name")),
            description: text(form, "description"),
            instructions: text(form, "instructions"),
          })
          .pipe(
            Effect.map(() => {
              kept?.done();
              onClose();
            }),
          );
    }
  };

  return (
    <ModalForm
      title="Add skills"
      description={DESCRIPTIONS[from]}
      action={from === "write" ? "Save" : "Continue"}
      onCancel={onClose}
      onSaved={() => undefined}
      onSubmit={submit}
      // Where to look is typed again in a moment.
      draft={from === "write" ? kept?.of({ chosen: scope, words: ["name", "description", "instructions"] }) : undefined}
    >
      <OneOf label="From" options={kinds} value={from} onChange={setFrom} />
      {from === "repository" && (
        <>
          <div className="grid gap-1">
            <Field
              label="Address"
              required
              placeholder="https://github.com/anthropics/skills"
              value={address}
              aria-invalid={repository.error !== null}
              onChange={({ target, nativeEvent }) => {
                setAddress(target.value);
                if (nativeEvent instanceof InputEvent && nativeEvent.inputType === "insertFromPaste") {
                  repository.stands(target.value);
                }
              }}
            />
            {/* It has its place also while there is nothing to say, as it comes by itself. */}
            <Tip whenCut says={repository.error?.message ?? ""}>
              <p
                role="alert"
                className="-mb-3 line-clamp-2 min-h-8 text-xs/4 wrap-anywhere text-error-foreground sm:line-clamp-1 sm:min-h-4"
              >
                {repository.error?.message}
              </p>
            </Tip>
          </div>
          {credential.field}
          <RepositoryPickers repository={repository} />
        </>
      )}
      {from === "server" && (
        <OneOf
          label="MCP server"
          options={servers.map((name) => ({ id: name, name: calledServer(name) }))}
          value={server}
          onChange={setServer}
        />
      )}
      {from === "upload" && <Upload files={files} onChange={setFiles} />}
      {from === "write" && (
        <>
          <Field
            label="Name"
            name="name"
            required
            {...SKILL_NAME}
            placeholder="release-notes"
            defaultValue={filled["name"]}
          />
          <Labeled label="What it does and when to use it" hint="Agents decide by this when to use it.">
            <Textarea
              name="description"
              required
              rows={2}
              maxLength={MAX_DESCRIPTION}
              defaultValue={filled["description"]}
              placeholder="Writes release notes from merged pull requests. Use it before a release."
            />
          </Labeled>
          <EntityScopeField value={scope} onChange={setScope} />
          <Labeled label="Instructions">
            <Textarea
              name="instructions"
              required
              rows={8}
              className="font-mono"
              defaultValue={filled["instructions"]}
            />
          </Labeled>
        </>
      )}
    </ModalForm>
  );
}

interface UploadProps {
  readonly files: ReadonlyArray<File>;
  readonly onChange: (files: ReadonlyArray<File>) => void;
}

function Upload({ files, onChange }: UploadProps) {
  const archive = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const [first] = files;
  const top = first?.webkitRelativePath.split("/")[0] ?? "";
  return (
    <div className="grid gap-2">
      <div className="flex gap-2">
        <Button variant="outline" onClick={() => folder.current?.click()}>
          <FolderIcon />
          Choose a folder
        </Button>
        <Button variant="outline" onClick={() => archive.current?.click()}>
          <FileArchiveIcon />
          Choose an archive
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {first === undefined
          ? "Nothing selected."
          : top === ""
            ? first.name
            : `${top}, ${Plural.count(files.length, "file")}`}
      </p>
      <input
        ref={archive}
        type="file"
        accept=".zip,.skill"
        hidden
        aria-label="Archive"
        onChange={({ currentTarget }) => {
          onChange([...(currentTarget.files ?? [])]);
        }}
      />
      <input
        ref={(element) => {
          // React has no property for it.
          element?.setAttribute("webkitdirectory", "");
          folder.current = element;
        }}
        type="file"
        hidden
        aria-label="Folder"
        onChange={({ currentTarget }) => {
          onChange([...(currentTarget.files ?? [])]);
        }}
      />
    </div>
  );
}
