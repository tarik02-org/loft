import { useCommand } from "@loft/plugin/client/Command";
import { useStart } from "@loft/plugin/client/start";
import { orTell, tell } from "@loft/plugin/client/tell";
import { OtherDraft } from "@loft/plugin/kit/OtherDraft";
import { Choice } from "@loft/ui/Choice";
import { Fold } from "@loft/ui/Fold";
import { Button } from "@loft/ui/button";
import { Input } from "@loft/ui/input";
import { Note } from "@loft/ui/notes";
import * as Effect from "effect/Effect";
import { useRef, useState } from "react";

import { useUpdate } from "../client/coding.ts";
import { SEND_COMMENT } from "../client/commands.ts";
import { changeOf } from "../client/editing.ts";
import type { useEditing } from "../client/editing.ts";
import type { Issue, Pull } from "../contract/Forge.ts";
import { MarkdownField } from "./MarkdownField.tsx";
import { OF_FINGERS } from "./presentation.tsx";
import { Prose } from "./Prose.tsx";

const WORDS = { title: "title", body: "description" } as const;

interface EditFormProps {
  readonly item: Pull | Issue;
  readonly editing: ReturnType<typeof useEditing>;
}

/** The title and the description in the place where they are read, until they are saved. */
export function EditForm({ item: { ref, title, body }, editing }: EditFormProps) {
  const { name, edit, contested, write, takeTheirs, keepMine, done, restore } = editing;
  const update = useUpdate();
  const start = useStart();
  const form = useRef<HTMLFormElement>(null);
  const [part, setPart] = useState<"write" | "preview">("write");
  const [areTheirsShown, setAreTheirsShown] = useState(false);

  const save = () => {
    if (edit === undefined || update.isPending || contested.length > 0 || edit.title.trim() === "") {
      return;
    }
    const wanted = changeOf(edit);
    if (wanted === undefined) {
      done(edit);
      return;
    }
    const { change, was } = wanted;
    const undo = update
      .run({
        ref,
        change: {
          ...(was.title === undefined || was.title === "" ? {} : { title: was.title }),
          ...(was.body === undefined ? {} : { body: was.body }),
        },
        was: {
          ...(change.title === undefined ? {} : { title: change.title }),
          ...(change.body === undefined ? {} : { body: change.body }),
        },
      })
      .pipe(orTell("Couldn't undo the change"));
    start(
      update.run({ ref, change, was }).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            done(edit);
          }),
        ),
        tell({ says: "Saved", action: { name: "Undo", run: undo } }),
        // The form says it.
        Effect.ignore,
      ),
    );
  };
  useCommand(SEND_COMMENT, save, { when: () => form.current?.contains(document.activeElement) === true });

  const giveUp = () => {
    const had = edit;
    update.reset();
    done();
    if (had !== undefined && changeOf(had) !== undefined) {
      start(
        Effect.void.pipe(
          tell({
            says: "Changes discarded",
            action: {
              name: "Undo",
              run: Effect.sync(() => {
                restore(had);
              }),
            },
          }),
        ),
      );
    }
  };

  if (edit === undefined) {
    return null;
  }
  const what = contested.map((field) => WORDS[field]).join(" and the ");
  return (
    <form
      ref={form}
      aria-label="Edit the title and description"
      data-anchor="title"
      className="grid min-w-0 gap-2 px-4 pt-4"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <Input
        autoFocus
        aria-label="Title"
        className="font-semibold"
        value={edit.title}
        onChange={({ target }) => {
          const next = target.value;
          write("title", () => next);
        }}
      />
      {contested.length > 0 && (
        <Note tone="warning" role="alert">
          <p>Somebody has changed the {what} since you began.</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <Button
              size="xs"
              variant="outline"
              className={OF_FINGERS}
              aria-expanded={areTheirsShown}
              onClick={() => {
                setAreTheirsShown(!areTheirsShown);
              }}
            >
              {areTheirsShown ? "Hide theirs" : "Show theirs"}
            </Button>
            <Button
              size="xs"
              variant="outline"
              className={OF_FINGERS}
              onClick={() => {
                const had = edit;
                takeTheirs();
                start(
                  Effect.void.pipe(
                    tell({
                      says: "Your text was replaced",
                      action: {
                        name: "Undo",
                        run: Effect.sync(() => {
                          done();
                          restore(had);
                        }),
                      },
                    }),
                  ),
                );
              }}
            >
              Use theirs
            </Button>
            <Button
              size="xs"
              variant="outline"
              className={OF_FINGERS}
              onClick={() => {
                update.reset();
                keepMine();
              }}
            >
              Keep mine
            </Button>
          </div>
          <Fold open={areTheirsShown}>
            <div className="mt-2 max-h-72 overflow-y-auto rounded-lg border border-border p-3">
              {contested.includes("title") && <p className="mb-2 font-semibold">{title}</p>}
              {contested.includes("body") && <Prose of="theirs" text={body} />}
            </div>
          </Fold>
        </Note>
      )}
      {part === "write" ? (
        <MarkdownField
          of={ref}
          aria-label="Description"
          placeholder="Description"
          rows={8}
          className="[&_textarea]:max-h-[60dvh]"
          value={edit.body}
          onWrite={(to) => {
            write("body", to);
          }}
        />
      ) : (
        <div className="min-h-40 rounded-lg border border-border px-3 py-2">
          <Prose of="preview" text={edit.body} />
        </div>
      )}
      <OtherDraft names={[name]} />
      {update.error !== null && contested.length === 0 && (
        <p role="alert" className="text-xs text-error-foreground">
          {update.error.message}
        </p>
      )}
      <div className="flex items-center gap-2">
        <Choice
          label="Description"
          size="sm"
          options={[
            { id: "write", name: "Write" },
            { id: "preview", name: "Preview" },
          ]}
          value={part}
          onChange={setPart}
        />
        <span className="flex-1" />
        <Button size="xs" variant="ghost-muted" className={OF_FINGERS} onClick={giveUp}>
          Cancel
        </Button>
        <Button
          size="xs"
          type="submit"
          className={OF_FINGERS}
          isBusy={update.isPending}
          disabled={contested.length > 0 || edit.title.trim() === ""}
        >
          Save
        </Button>
      </div>
    </form>
  );
}
