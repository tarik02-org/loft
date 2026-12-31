import { useEndMayAsk, useGiveTag, useLetAsk, useMayAsk, useTagged, useTakeTag } from "@loft/client/queries/requests";
import { useProjects } from "@loft/client/queries/lists";
import { MayAskId } from "@loft/domain/MayAsk";
import type { ForWhom, MayAsk, Tag, Tagged } from "@loft/domain/MayAsk";
import { whoKey } from "@loft/domain/Who";
import type { MayAskForProps } from "@loft/plugin/kit/MayAskFor";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { Things } from "@loft/ui/Things";
import { FormDialog } from "@loft/ui/dialogs";
import { Chips, FieldGroup, Labeled, text } from "@loft/ui/fields";
import { Note, Problem } from "@loft/ui/notes";
import { Textarea } from "@loft/ui/textarea";
import { useNow } from "@loft/ui/useNow";
import * as Elapsed from "@loft/utils/Elapsed";
import * as Plural from "@loft/utils/Plural";
import { MessageCircleQuestionIcon, TagIcon, XIcon } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";

import { TagPicker } from "#/components/permissions/TagPicker.tsx";
import { ProjectPicker } from "#/components/projects/ProjectPicker.tsx";

const LONGEST = 500;
const NOTHING: ReadonlyArray<MayAsk> = [];
const NOBODY: ReadonlyArray<Tagged> = [];
const NO_ACCOUNTS: MayAskForProps["accounts"] = [];

/** Whom it is for, by one name. */
export const calledIn = (whom: ForWhom): string => (whom._tag === "Tag" ? whom.tag : whom.name);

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

/** Everybody who has a tag, by their names. */
function usePeople() {
  const { data, isPending, error } = useTagged();
  return {
    tagged: data ?? NOBODY,
    isPending,
    error,
    named: (tag: Tag): string => {
      if (error !== null) {
        return "Couldn’t load who has this tag";
      }
      if (isPending) {
        return "Loading…";
      }
      const names = new Set(data.flatMap((one) => (one.tag === tag ? [one.name] : [])));
      return names.size === 0 ? "No contact has this tag" : [...names].join(", ");
    },
  };
}

/** Those that it holds for and that are not of this contact, or not any more. Nothing but the ID is kept of them. */
const othersOf = (one: MayAsk | undefined, accounts: MayAskForProps["accounts"]): MayAskForProps["accounts"] => {
  const its = new Set(accounts.map(({ who }) => whoKey(who)));
  return (one?.accounts ?? [])
    .filter((who) => !its.has(whoKey(who)))
    .map((who) => ({ who, label: `${who.id}, ${who.placeName ?? who.service}` }));
};

interface WordsDialogProps {
  readonly one: MayAsk | undefined;
  readonly title: string;
  readonly description?: string;
  /** Throws what is still to be chosen. */
  readonly whom: () => ForWhom;
  /** What comes before the words, and what after the place. */
  readonly first?: ReactNode;
  readonly children?: ReactNode;
  readonly onClose: () => void;
}

function WordsDialog({ one, title, description, whom, first, children, onClose }: WordsDialogProps) {
  const letAsk = useLetAsk();
  const [projectId, setProjectId] = useState(one?.projectId ?? null);
  const [id] = useState(() => one?.id ?? MayAskId.make(crypto.randomUUID()));
  return (
    <FormDialog
      title={title}
      {...(description === undefined ? {} : { description })}
      onClose={onClose}
      onSubmit={(form) => letAsk.mutateAsync({ id, words: text(form, "words"), whom: whom(), projectId })}
    >
      {first}
      <Labeled
        label="May ask for"
        hint="Agents then do it without asking you, once for each message. For everything else, their level in the rules of the chat counts. With Read only, this has no effect."
      >
        <Textarea
          name="words"
          required
          autoFocus={first === undefined}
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
      {children}
    </FormDialog>
  );
}

interface AccountsDialogProps
  extends Pick<MayAskForProps, "name" | "isBot">, Pick<WordsDialogProps, "one" | "onClose"> {
  /** Those that can be chosen; none where only the words and the place are changed. */
  readonly accounts?: MayAskForProps["accounts"];
}

function AccountsDialog({ one, name, isBot, accounts = NO_ACCOUNTS, onClose }: AccountsDialogProps) {
  const had = new Set(one?.accounts.map(whoKey));
  const all = [...accounts, ...othersOf(one, accounts)];
  const [chosen, setChosen] = useState<ReadonlyArray<string>>(
    all.map(({ who }) => whoKey(who)).filter((key) => one === undefined || had.has(key)),
  );
  return (
    <WordsDialog
      one={one}
      title={`What ${name} may ask for`}
      whom={() => ({
        _tag: "Accounts",
        name,
        accounts: all.map(({ who }) => who).filter((who) => chosen.includes(whoKey(who))),
      })}
      onClose={onClose}
    >
      {all.length > 1 && (
        <Chips
          label="From"
          options={all.map(({ who, label }) => ({ id: whoKey(who), name: label }))}
          selected={chosen}
          onChange={setChosen}
        />
      )}
      {isBot && <Note tone="warning">Whoever can get text into this bot’s messages can ask for this, too.</Note>}
    </WordsDialog>
  );
}

function TagDialog({ one, tag: its, onClose }: Pick<WordsDialogProps, "one" | "onClose"> & { readonly tag?: Tag }) {
  const people = usePeople();
  const take = useTakeTag();
  const [tag, setTag] = useState(its);
  const members = tag === undefined ? NOBODY : people.tagged.filter((entry) => entry.tag === tag);
  return (
    <WordsDialog
      one={one}
      title={its === undefined ? "What a tag lets people ask for" : `What “${its}” lets people ask for`}
      {...(tag === undefined ? {} : { description: people.named(tag) })}
      whom={() => {
        if (tag === undefined) {
          throw new Error("Choose a tag");
        }
        if (people.error !== null || people.isPending) {
          throw new Error("Wait until who has this tag is loaded");
        }
        return { _tag: "Tag", tag };
      }}
      {...(its === undefined
        ? {
            first: (
              <TagPicker label="Tag" none="Choose a tag" chosen={tag === undefined ? [] : [tag]} onPick={setTag} />
            ),
          }
        : {})}
      onClose={onClose}
    >
      {tag !== undefined && members.length > 0 && (
        <FieldGroup label="Who has this tag">
          <div className="flex flex-wrap gap-1.5">
            {members.map(({ name, who }) => (
              <span
                key={whoKey(who)}
                className="inline-flex items-center gap-1 rounded-md border border-border bg-surface-subtle px-2 py-1 text-xs"
              >
                <span>
                  {name} ({who.service})
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${name} from ${tag}`}
                  disabled={take.isPending}
                  className="text-muted-foreground hover:text-foreground disabled:opacity-50"
                  onClick={() => {
                    take.mutate({ tag, accounts: [who] }, { failed: "Couldn’t take the tag away" });
                  }}
                >
                  <XIcon className="size-3.5" aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        </FieldGroup>
      )}
    </WordsDialog>
  );
}

const ENDS = "Agents ask you again, also for what is on its way.";
const endsFor = ({ whom }: MayAsk): string =>
  whom._tag === "Tag" ? `This is for everybody with the tag “${whom.tag}”. ${ENDS}` : ENDS;

/** Of one person or bot, beside who they are: their tags, and all that these and words of their own let them ask for. */
export function MayAskFor({ name, isBot, accounts }: MayAskForProps) {
  const { data = NOTHING, error } = useMayAsk();
  const { data: tagged = NOBODY, error: untold } = useTagged();
  const end = useEndMayAsk();
  const give = useGiveTag();
  const take = useTakeTag();
  const detail = useDetail();
  const its = new Set(accounts.map(({ who }) => whoKey(who)));
  const tags = [...new Set(tagged.flatMap(({ tag, who }) => (its.has(whoKey(who)) ? [tag] : [])))];
  const things = data.filter((one) => one.accounts.some((who) => its.has(whoKey(who))));
  return (
    <>
      <div className="grid gap-2">
        <TagPicker
          label="Tags"
          none="None"
          several
          chosen={tags}
          isBusy={give.isPending || take.isPending}
          onPick={(tag) => {
            const all = accounts.map(({ who }) => who);
            if (tags.includes(tag)) {
              take.mutate({ tag, accounts: all }, { failed: "Couldn’t take the tag away" });
            } else {
              give.mutate({ tag, name, accounts: all }, { failed: "Couldn’t give the tag" });
            }
          }}
        />
        {isBot && things.some(({ whom }) => whom._tag === "Tag") && (
          <Note tone="warning">
            Whoever can get text into this bot’s messages can ask for what its tags allow, too.
          </Note>
        )}
        <Problem error={untold} />
      </div>
      <Things
        id="may-ask-for"
        title="May ask for"
        empty="Nothing without asking you."
        things={things}
        error={error ?? end.error}
        keyOf={({ id }) => id}
        nameOf={({ words }) => words}
        detail={(one) => {
          const from = new Set(one.accounts.map(whoKey));
          // Of a tag, the others are other people.
          const others = one.whom._tag === "Tag" ? NO_ACCOUNTS : othersOf(one, accounts);
          const heard = [...accounts.filter(({ who }) => from.has(whoKey(who))), ...others];
          return [
            ...(one.whom._tag === "Tag" ? [`By the tag “${one.whom.tag}”`] : []),
            detail(one),
            ...(heard.length === accounts.length && others.length === 0
              ? []
              : [`only from ${heard.map(({ label }) => label).join("; ")}`]),
          ].join(" · ");
        }}
        dialog={(one, onClose) =>
          one?.whom._tag === "Tag" ? (
            <TagDialog one={one} tag={one.whom.tag} onClose={onClose} />
          ) : (
            <AccountsDialog one={one} name={name} isBot={isBot} accounts={accounts} onClose={onClose} />
          )
        }
        warning={endsFor}
        onRemove={({ id }) => end.mutateAsync(id)}
      />
    </>
  );
}

/** Of all others, in the settings. What one person alone may ask for is said where they are known. */
export function MayAskList({ part }: { readonly part: SettingsPart }) {
  const { data = NOTHING, error } = useMayAsk();
  const end = useEndMayAsk();
  const detail = useDetail();
  const people = usePeople();
  return (
    <Things
      {...part}
      empty="Nothing without asking you."
      things={data}
      error={error ?? people.error ?? end.error}
      keyOf={({ id }) => id}
      nameOf={({ whom, words }) => `${calledIn(whom)}: ${words}`}
      iconOf={({ whom }) => (whom._tag === "Tag" ? TagIcon : MessageCircleQuestionIcon)}
      detail={(one) => (one.whom._tag === "Tag" ? `${people.named(one.whom.tag)} · ${detail(one)}` : detail(one))}
      dialog={(one, onClose) =>
        one?.whom._tag === "Accounts" ? (
          <AccountsDialog
            one={one}
            name={one.whom.name}
            isBot={one.accounts.some((who) => who.isBot === true)}
            onClose={onClose}
          />
        ) : (
          <TagDialog one={one} {...(one === undefined ? {} : { tag: one.whom.tag })} onClose={onClose} />
        )
      }
      warning={endsFor}
      onRemove={({ id }) => end.mutateAsync(id)}
    />
  );
}
