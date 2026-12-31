import { useAnswerFoundServers, useFoundServers } from "@loft/client/queries/mcpServers";
import { isKey } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import { showHidden } from "@loft/domain/hiddenText";
import { isOpen } from "@loft/domain/McpFile";
import type { FoundMcpServer, McpWanted } from "@loft/domain/McpFile";
import type { ProjectId } from "@loft/domain/Project";
import type { FolderId } from "@loft/domain/ProjectFolder";
import { CredentialPicker } from "@loft/plugin/kit/CredentialField";
import { Button } from "@loft/ui/button";
import { DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { FieldGroup, typed } from "@loft/ui/fields";
import { Input } from "@loft/ui/input";
import * as Plural from "@loft/utils/Plural";
import { useState } from "react";

const keyOf = ({ file, entry }: Pick<FoundMcpServer, "file" | "entry">) => `${file} ${entry}`;

/** Which one is meant, as it stands there now. */
const said = ({ folderId, file, entry, digest }: FoundMcpServer) => ({ folderId, file, entry, digest });

interface FoundServersProps {
  readonly projectId: ProjectId;
  readonly folderId: FolderId;
}

/** Says that files in a folder name MCP servers of which nobody has said anything yet, and opens them. */
export function FoundServers({ projectId, folderId }: FoundServersProps) {
  const { data = [] } = useFoundServers(projectId);
  const [isLooking, setIsLooking] = useState(false);
  const servers = data.filter((one) => one.folderId === folderId && isOpen(one));
  const files = [...new Set(servers.map(({ file }) => file))].join(", ");
  return (
    <>
      {servers.length > 0 && (
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            setIsLooking(true);
          }}
        >
          {Plural.count(servers.length, "server")} in {files}…
        </Button>
      )}
      <DialogPresence>
        {isLooking ? (
          <FoundServersDialog
            projectId={projectId}
            servers={data.filter((one) => one.folderId === folderId && (isOpen(one) || one.problem !== null))}
            onClose={() => {
              setIsLooking(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
    </>
  );
}

interface FoundServersDialogProps {
  readonly projectId: ProjectId;
  readonly servers: ReadonlyArray<FoundMcpServer>;
  readonly onClose: () => void;
}

/** Each with the command as it would run. What is not ticked is not asked about again, until it is another one. */
function FoundServersDialog({ projectId, servers, onClose }: FoundServersDialogProps) {
  const answer = useAnswerFoundServers();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [chosen, setChosen] = useState<ReadonlyMap<string, CredentialRef>>(new Map());
  const wanted = servers.filter((one) => ticked.has(keyOf(one)));
  const valuesOf = (form: FormData, server: FoundMcpServer) =>
    Object.fromEntries(
      server.wants.flatMap(({ name, usual, takes }): ReadonlyArray<readonly [string, McpWanted]> => {
        const field = `${keyOf(server)} ${name}`;
        const ref = chosen.get(field);
        if (ref !== undefined) {
          return [[name, { _tag: "Credential", ref }]];
        }
        const text = typed(form, field);
        if (takes === "credential" || (text === "" && usual === null)) {
          throw new Error(`Enter a value for ${name}, used by ${server.entry}`);
        }
        return text === "" ? [] : [[name, { _tag: "Text", text }]];
      }),
    );
  return (
    <FormDialog
      title="MCP servers in this folder"
      description="Nothing runs until you add it. Then all threads in the project can use it."
      action={wanted.length === 0 ? "Skip" : `Add ${wanted.length}`}
      onClose={onClose}
      onSubmit={(form) =>
        answer.run({
          projectId,
          added: wanted.map((one) => Object.assign(said(one), { values: valuesOf(form, one) })),
          declined: servers.filter((one) => isOpen(one) && !ticked.has(keyOf(one))).map(said),
        })
      }
    >
      {servers.map((server) => {
        const key = keyOf(server);
        const { entry, name, text, problem, state, wants } = server;
        const isTicked = ticked.has(key);
        return (
          <div key={key} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2">
            <input
              type="checkbox"
              aria-label={`Add ${showHidden(entry)}`}
              className="mt-1 size-3.5 shrink-0 cursor-pointer accent-primary disabled:cursor-not-allowed max-sm:size-5"
              disabled={problem !== null}
              checked={isTicked}
              onChange={() => {
                const next = new Set(ticked);
                if (!isTicked) {
                  next.add(key);
                } else {
                  next.delete(key);
                }
                setTicked(next);
              }}
            />
            <div className="grid min-w-0 gap-2">
              <p className="wrap-anywhere">
                <span className="font-medium">{showHidden(entry)}</span>
                {entry !== name && problem === null && <span className="text-muted-foreground"> as {name}</span>}
                {state === "changed" && <span className="text-muted-foreground"> · changed since you added it</span>}
              </p>
              {text !== "" && (
                <code className="rounded-lg bg-muted/60 px-3 py-2 font-mono text-xs wrap-anywhere whitespace-pre-wrap">
                  {showHidden(text)}
                </code>
              )}
              {problem !== null && <p className="text-xs text-muted-foreground">{showHidden(problem)}</p>}
              {isTicked &&
                wants.map(({ name: variable, usual, takes }) => {
                  const field = `${key} ${variable}`;
                  const ref = chosen.get(field);
                  const picker = takes !== "text" && (
                    <CredentialPicker
                      label={`${variable} from the keychain`}
                      isLabelHidden
                      choice={ref === undefined ? { _tag: "None" } : { _tag: "Stored", ref }}
                      none={takes === "credential" ? "Choose from the keychain" : "As typed"}
                      ways={[]}
                      whyNot={({ kind }) => (isKey(kind) ? "This key signs or decrypts files" : undefined)}
                      onChange={(choice) => {
                        const next = new Map(chosen);
                        if (choice._tag === "Stored") {
                          next.set(field, choice.ref);
                        } else {
                          next.delete(field);
                        }
                        setChosen(next);
                      }}
                    />
                  );
                  return (
                    <FieldGroup key={variable} label={variable}>
                      {takes === "credential" ? (
                        picker
                      ) : (
                        <div className="grid grid-cols-2 gap-2">
                          <Input
                            aria-label={variable}
                            name={field}
                            autoComplete="off"
                            spellCheck={false}
                            disabled={ref !== undefined}
                            required={usual === null}
                            placeholder={usual ?? undefined}
                          />
                          {picker}
                        </div>
                      )}
                    </FieldGroup>
                  );
                })}
            </div>
          </div>
        );
      })}
    </FormDialog>
  );
}
