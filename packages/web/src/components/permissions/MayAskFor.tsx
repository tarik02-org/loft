import { useEndMayAsk, useLetAsk, useMayAsk } from "@loft/client/queries/requests";
import { useProjects } from "@loft/client/queries/lists";
import { MayAskId } from "@loft/domain/MayAsk";
import type { MayAsk } from "@loft/domain/MayAsk";
import { whoKey } from "@loft/domain/Who";
import type { MayAskForProps } from "@loft/plugin/kit/MayAskFor";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { Things } from "@loft/ui/Things";
import { FormDialog } from "@loft/ui/dialogs";
import { Chips, FieldGroup, Labeled, text } from "@loft/ui/fields";
import { Note } from "@loft/ui/notes";
import { Textarea } from "@loft/ui/textarea";
import { useNow } from "@loft/ui/useNow";
import * as Elapsed from "@loft/utils/Elapsed";
import * as Plural from "@loft/utils/Plural";
import { MessageCircleQuestionIcon } from "lucide-react";
import { useState } from "react";

import { ProjectPicker } from "#/components/projects/ProjectPicker.tsx";

const LONGEST = 500;
const NOTHING: ReadonlyArray<MayAsk> = [];
const NO_ACCOUNTS: MayAskForProps["accounts"] = [];

/** Where it holds, and how often it was made use of. */
function useDetail() {
  const projects = useProjects();
  const now = useNow();
  return ({ projectId, used, lastUsed }: MayAsk): string => {
    const where =
      projectId === null ? "In any project" : `In ${projects.find(({ id }) => id === projectId)?.name ?? "a project"}`;
    return lastUsed === null
      ? `${where} · not used yet`
      : `${where} · ${Plural.count(used, "time")}, last ${Elapsed.ago(lastUsed.at, now)}`;
  };
}

/** Those that it holds for and that are not of this contact, or not any more. Nothing but the ID is kept of them. */
const othersOf = (one: MayAsk | undefined, accounts: MayAskForProps["accounts"]): MayAskForProps["accounts"] => {
  const its = new Set(accounts.map(({ who }) => whoKey(who)));
  return (one?.accounts ?? [])
    .filter((who) => !its.has(whoKey(who)))
    .map((who) => ({ who, label: `${who.id}, ${who.placeName ?? who.service}` }));
};

interface MayAskDialogProps extends Pick<MayAskForProps, "name" | "isBot"> {
  readonly one: MayAsk | undefined;
  /** Those that can be chosen; none where only the words and the place are changed. */
  readonly accounts?: MayAskForProps["accounts"];
  readonly onClose: () => void;
}

function MayAskDialog({ one, name, isBot, accounts = NO_ACCOUNTS, onClose }: MayAskDialogProps) {
  const letAsk = useLetAsk();
  const [projectId, setProjectId] = useState(one?.projectId ?? null);
  const had = new Set(one?.accounts.map(whoKey));
  const all = [...accounts, ...othersOf(one, accounts)];
  const [chosen, setChosen] = useState<ReadonlyArray<string>>(
    all.map(({ who }) => whoKey(who)).filter((key) => one === undefined || had.has(key)),
  );
  const [id] = useState(() => one?.id ?? MayAskId.make(crypto.randomUUID()));
  return (
    <FormDialog
      title={`What ${name} may ask for`}
      onClose={onClose}
      onSubmit={(form) =>
        letAsk.mutateAsync({
          id,
          words: text(form, "words"),
          name,
          projectId,
          accounts: all.map(({ who }) => who).filter((who) => chosen.includes(whoKey(who))),
        })
      }
    >
      <Labeled
        label="May ask for"
        hint="Agents then do it without asking you, once for each message. For everything else, their level in the rules of the chat counts. With Read only, this has no effect."
      >
        <Textarea
          name="words"
          required
          autoFocus
          rows={3}
          maxLength={LONGEST}
          defaultValue={one?.words ?? ""}
          placeholder="A deploy to staging of shop, by the workflow deploy.yml"
        />
      </Labeled>
      <FieldGroup label="Where">
        <div className="flex">
          <ProjectPicker none="Any project" side="bottom" value={projectId} onPick={setProjectId} />
        </div>
      </FieldGroup>
      {all.length > 1 && (
        <Chips
          label="From"
          options={all.map(({ who, label }) => ({ id: whoKey(who), name: label }))}
          selected={chosen}
          onChange={setChosen}
        />
      )}
      {isBot && <Note tone="warning">Whoever can get text into this bot’s messages can ask for this, too.</Note>}
    </FormDialog>
  );
}

/** Of one person or bot, beside who they are. */
export function MayAskFor({ name, isBot, accounts }: MayAskForProps) {
  const { data = NOTHING, error } = useMayAsk();
  const end = useEndMayAsk();
  const detail = useDetail();
  const its = new Set(accounts.map(({ who }) => whoKey(who)));
  return (
    <Things
      id="may-ask-for"
      title="May ask for"
      empty="Nothing without asking you."
      things={data.filter((one) => one.accounts.some((who) => its.has(whoKey(who))))}
      error={error ?? end.error}
      keyOf={({ id }) => id}
      nameOf={({ words }) => words}
      detail={(one) => {
        const from = new Set(one.accounts.map(whoKey));
        const others = othersOf(one, accounts);
        const heard = [...accounts.filter(({ who }) => from.has(whoKey(who))), ...others];
        return heard.length === accounts.length && others.length === 0
          ? detail(one)
          : `${detail(one)} · only from ${heard.map(({ label }) => label).join("; ")}`;
      }}
      dialog={(one, onClose) => (
        <MayAskDialog one={one} name={name} isBot={isBot} accounts={accounts} onClose={onClose} />
      )}
      warning={() => "Agents ask you again, also for what is on its way."}
      onRemove={({ id }) => end.mutateAsync(id)}
    />
  );
}

/** Of all others, in the settings. Whom it is for is said where they are known. */
export function MayAskList({ part }: { readonly part: SettingsPart }) {
  const { data = NOTHING, error } = useMayAsk();
  const end = useEndMayAsk();
  const detail = useDetail();
  return (
    data.length > 0 && (
      <Things
        {...part}
        ways={[]}
        empty={null}
        things={data}
        error={error ?? end.error}
        keyOf={({ id }) => id}
        nameOf={({ name, words }) => `${name}: ${words}`}
        iconOf={() => MessageCircleQuestionIcon}
        detail={detail}
        dialog={(one, onClose) => (
          <MayAskDialog
            one={one}
            name={one?.name ?? ""}
            isBot={one?.accounts.some((who) => who.isBot === true) === true}
            onClose={onClose}
          />
        )}
        warning={() => "Agents ask you again, also for what is on its way."}
        onRemove={({ id }) => end.mutateAsync(id)}
      />
    )
  );
}
