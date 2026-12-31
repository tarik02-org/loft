import { useSkillTexts } from "@loft/client/queries/skills";
import { showHidden } from "@loft/domain/hiddenText";
import type { OfferId, SkillFile } from "@loft/domain/Skill";
import { TextDiff } from "@loft/ui/TextDiff";
import { Failed } from "@loft/ui/notes";
import * as FileSize from "@loft/utils/FileSize";

import { changedFiles, isProgram } from "#/components/settings/skills/skillFiles.ts";
import type { FileChange } from "#/components/settings/skills/skillFiles.ts";

interface SkillChangesProps {
  readonly before: ReadonlyArray<SkillFile>;
  readonly after: ReadonlyArray<SkillFile>;
  /** Where the later ones are. */
  readonly offer: OfferId;
}

/** What a newer version changes. */
export function SkillChanges({ before, after, offer }: SkillChangesProps) {
  const changes = changedFiles(before, after);
  const { texts, error } = useSkillTexts(
    changes.flatMap((change) => [change.before, change.after].filter((file) => file !== undefined)),
    offer,
  );
  return (
    <>
      {error !== null && <Failed error={error} />}
      {texts !== undefined &&
        changes.map((change) => (
          <Changed
            key={change.path}
            change={change}
            before={change.before === undefined ? "" : texts.get(change.before.digest)}
            after={change.after === undefined ? "" : texts.get(change.after.digest)}
          />
        ))}
    </>
  );
}

const whatHappened = ({ before, after }: FileChange): string => {
  const became =
    after !== undefined && after.isExecutable && before?.isExecutable !== true
      ? ", can be run"
      : before?.isExecutable === true && after?.isExecutable === false
        ? ", can no longer be run"
        : after !== undefined && isProgram(after)
          ? ", a program"
          : "";
  return `${before === undefined ? "Added" : after === undefined ? "Removed" : before.digest === after.digest ? "Same content" : "Changed"}${became}`;
};

const sizeOf = (file: SkillFile | undefined) => (file === undefined ? "nothing" : FileSize.say(file.size));

interface ChangedProps {
  readonly change: FileChange;
  /** `null` for what is not text. */
  readonly before: string | null | undefined;
  readonly after: string | null | undefined;
}

function Changed({ change, before, after }: ChangedProps) {
  const { path } = change;
  const isText = typeof before === "string" && typeof after === "string";
  return (
    <section aria-label={path} className="overflow-hidden rounded-lg border bg-background">
      <h3 className="flex items-baseline gap-2 border-b bg-muted/45 px-3 py-1.5 text-xs">
        <span className="min-w-0 flex-1 truncate font-mono">{path}</span>
        <span className="shrink-0 text-muted-foreground">{whatHappened(change)}</span>
      </h3>
      {!isText ? (
        <p className="px-3 py-2 text-xs text-muted-foreground">
          Not text: {sizeOf(change.before)} → {sizeOf(change.after)}
        </p>
      ) : (
        before !== after && <TextDiff name={path} before={showHidden(before)} after={showHidden(after)} />
      )}
    </section>
  );
}
