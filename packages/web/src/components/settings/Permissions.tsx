import { useGeneralSettings } from "@loft/client/queries/settings";
import { useGivenSecrets, useTakeSecretBack } from "@loft/client/queries/credentials";
import { useBringThreads } from "@loft/client/queries/broughtThreads";
import {
  useCredentials,
  useLevels,
  usePolicies,
  useProjects,
  useSettings,
  useThreads,
} from "@loft/client/queries/lists";
import { useMayAsk, useSaidByHand, useTakeBack } from "@loft/client/queries/requests";
import { endInWords } from "@loft/client/requests/longer";
import { describeThing } from "@loft/domain/accessWords";
import type { ByHand } from "@loft/domain/ByHand";
import type { ThreadId } from "@loft/domain/Thread";
import { plainNameOf } from "@loft/domain/Credential";
import { showHidden } from "@loft/domain/hiddenText";
import { choosable } from "@loft/domain/Level";
import type { ZoneId } from "@loft/domain/Zone";
import { withSaid } from "@loft/domain/SettingsChange";
import { settingsParts } from "@loft/domain/SettingsPart";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { ShownThing } from "@loft/ui/ShownThing";
import { Badge } from "@loft/ui/badge";
import { Button } from "@loft/ui/button";
import { useFirstRows } from "@loft/ui/firstRows";
import { Empty, Problem, State } from "@loft/ui/notes";
import { Select } from "@loft/ui/select";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { useIsSearched } from "@loft/ui/settingsSearch";
import { useNow } from "@loft/ui/useNow";
import * as Elapsed from "@loft/utils/Elapsed";
import { StampIcon } from "lucide-react";
import { useContext } from "react";

import { thingsOf } from "#/components/frame/page.ts";
import type { OwnPage } from "#/components/frame/page.ts";
import { LevelRow } from "#/components/levels/LevelRow.tsx";
import { ApproverInstructions, PART as INSTRUCTIONS } from "#/components/permissions/ApproverInstructions.tsx";
import { Levels } from "#/components/permissions/Levels.tsx";
import { MayAskList } from "#/components/permissions/MayAskFor.tsx";
import { BASIC_POLICY, Policies } from "#/components/permissions/Policies.tsx";
import { PART as UNANSWERED, UnansweredRow } from "#/components/permissions/UnansweredRow.tsx";
import { NOBODY, useApprovers, useHasApprover } from "#/components/permissions/useApprovers.ts";
import { usePlaceNames } from "#/components/permissions/usePlaceNames.ts";
import {
  OnlyEverywhere,
  PlaceContext,
  SameInAllZones,
  useChosenPlace,
  usePlaceSettings,
} from "#/components/settings/place.tsx";
import { calledServer } from "@loft/client/connection/serverTitles";

const PARTS = settingsParts({
  approver: {
    title: "Approver",
    description: "Approves what your own messages ask for.",
    words: "before you are asked automatic approval small model decides automatic allow nobody",
  },
  level: {
    title: "Levels",
    description: "Each thread has one.",
    words: "permissions access how far default autonomy usual",
  },
  policies: {
    title: "Policies",
    description: "Apply to every thread in a project, a zone or everywhere.",
    words: "rules allow deny never ask basics",
  },
  byHand: {
    title: "Your answers",
    description: "What you chose when an agent asked.",
    words: "allowed by hand revoke approvals always here allowed take back",
  },
  mayAsk: {
    title: "Others may ask for",
    description: "Agents do this for them without asking you. Add more in Contacts.",
    words: "people bots colleagues contacts deploy leave revoke chat slack telegram",
  },
  given: {
    title: "Credentials given to threads",
    description: "Agents in these threads use them without asking.",
    words: "secrets revoke passwords take back",
  },
});

/** What agents may do: by the level of a thread, by policies, and because a person once said so. */
function Permissions() {
  const zone = useChosenPlace(useContext(PlaceContext));
  const hasApprovers = useApprovers().length > 0;
  return (
    <>
      <Usual hasLevel={zone !== undefined} />
      <OnlyEverywhere>
        <ApproverRow />
        <Levels part={PARTS.level} />
      </OnlyEverywhere>
      <Policies part={PARTS.policies} zone={zone} />
      <ByHandList zoneId={zone?.id} />
      <OnlyEverywhere>
        <MayAskList part={PARTS.mayAsk} />
      </OnlyEverywhere>
      <GivenList zoneId={zone?.id} />
      <SameInAllZones what={hasApprovers ? "Approver and levels" : "Levels"} />
    </>
  );
}

function ApproverRow() {
  const kept = useSettings().approverInstructions;
  const { shown, change, changed, problem } = useGeneralSettings();
  const approvers = useApprovers();
  const [first] = approvers;
  if (first === undefined) {
    return null;
  }
  return (
    <>
      <Problem error={problem} />
      <SettingsSection id={null} title="Automatic approval">
        <SettingsRow
          {...PARTS.approver}
          description={shown.approver === NOBODY ? undefined : PARTS.approver.description}
          control={
            <Select<string>
              aria-label={PARTS.approver.title}
              value={shown.approver ?? first[0]}
              options={[...approvers, [NOBODY, "Off"]]}
              onChange={(approver) => {
                change(withSaid(shown, { approver }));
              }}
            />
          }
        />
      </SettingsSection>
      {shown.approver !== NOBODY && (
        <ApproverInstructions
          value={shown.approverInstructions}
          kept={kept}
          onTell={(approverInstructions) => changed(withSaid(shown, { approverInstructions }))}
        />
      )}
    </>
  );
}

const USUAL = { ...PARTS.level, title: "Default level", description: "For threads without one of their own." };

/** What holds in a place. Everywhere, the usual level is chosen in the list of them. */
function Usual({ hasLevel }: { readonly hasLevel: boolean }) {
  const { settings, inherited, change, problem } = usePlaceSettings();
  return (
    <>
      <Problem error={problem} />
      <SettingsSection id={null} title="Permissions">
        {hasLevel && (
          <LevelRow
            part={USUAL}
            said={settings.level}
            above={inherited.level}
            onSay={(level) => {
              change(withSaid(settings, { level }));
            }}
          />
        )}
        <UnansweredRow
          said={settings.unanswered}
          above={inherited.unanswered}
          onSay={(unanswered) => {
            change(withSaid(settings, { unanswered }));
          }}
        />
      </SettingsSection>
    </>
  );
}

const placeInWords = ({ _tag }: ByHand["place"], name: string): string =>
  _tag === "Thread"
    ? `In the thread “${name}”`
    : _tag === "Project"
      ? `In ${name}`
      : _tag === "Zone"
        ? `In all of ${name}`
        : name;

interface OfZoneProps {
  /** The zone that they are shown for; all there are without it. */
  readonly zoneId: ZoneId | undefined;
}

const isOfAll = ({ place }: Pick<ByHand, "place">) => place._tag === "Everywhere";

/** Those that count in a zone, its own first, and at the end one that somebody came for or searches. */
function useCountingIn(said: ReadonlyArray<ByHand>, zoneId: ZoneId | undefined): ReadonlyArray<ByHand> {
  const { id: cameFor } = useContext(ShownThing);
  const isSearched = useIsSearched();
  if (zoneId === undefined) {
    return said;
  }
  const isOwn = ({ place }: ByHand) => place._tag === "Zone" && place.zoneId === zoneId;
  return [
    ...said.filter(isOwn),
    ...said.filter(isOfAll),
    ...said.filter((one) => !isOwn(one) && !isOfAll(one) && (isSearched || one.id === cameFor)),
  ];
}

function ByHandList({ zoneId }: OfZoneProps) {
  const { data, error } = useSaidByHand();
  const said = useCountingIn(data ?? [], zoneId);
  const nameOf = usePlaceNames(said.map(({ place }) => place));
  const takeBack = useTakeBack();
  const now = useNow();
  const { action, rows } = useFirstRows(
    said.map(({ id, thing, word, place, endsAt, saidAt }) => {
      const what = showHidden(describeThing(thing, calledServer));
      /** On the page of a zone it has to be said that more than that changes. */
      const isWider = zoneId !== undefined && isOfAll({ place });
      const revoke = isWider ? "Revoke everywhere" : "Revoke";
      return (
        <SettingsRow
          key={id}
          id={id}
          title={what}
          description={`${placeInWords(place, nameOf(place))}, ${endInWords(endsAt, now)} · ${Elapsed.since(saidAt, now)}`}
          state={
            <>
              {word === "never" ? <State tone="bad">Never</State> : <State tone="good">Allow</State>}
              {isWider && <Badge variant="secondary">Everywhere</Badge>}
            </>
          }
          control={
            <Button
              size="xs"
              variant="outline"
              aria-label={`${revoke}: ${what}`}
              disabled={takeBack.isPending}
              onClick={() => {
                takeBack.mutate(id, { failed: SHOWN_HERE });
              }}
            >
              {revoke}
            </Button>
          }
        />
      );
    }),
  );
  return (
    <>
      <SettingsSection {...PARTS.byHand} action={action}>
        {data !== undefined && said.length === 0 && <Empty>Nothing yet.</Empty>}
        {rows}
      </SettingsSection>
      <Problem error={takeBack.error} />
      <Problem error={error} />
    </>
  );
}

/** Credentials that agents of a thread use without asking. */
function GivenList({ zoneId }: OfZoneProps) {
  const credentials = useCredentials();
  const threads = useThreads();
  const projects = useProjects();
  const now = useNow();
  const { data = [], error } = useGivenSecrets();
  const takeSecretBack = useTakeSecretBack();
  useBringThreads(data.map(({ threadId }) => threadId));
  const zoneOf = (threadId: ThreadId) => {
    const projectId = threads.find(({ id }) => id === threadId)?.projectId;
    return projects.find(({ id }) => id === projectId)?.zoneId;
  };
  const given = zoneId === undefined ? data : data.filter(({ threadId }) => zoneOf(threadId) === zoneId);
  return (
    <>
      {given.length > 0 && (
        <SettingsSection {...PARTS.given}>
          {given.map(({ threadId, ref, givenAt }) => {
            const name = plainNameOf(ref);
            const isOfThread = credentials.find((one) => one.ref === ref)?.isOfThread === true;
            return (
              <SettingsRow
                key={`${threadId} ${ref}`}
                id={null}
                title={name}
                description={`${threads.find(({ id }) => id === threadId)?.title ?? "A thread"} · ${Elapsed.since(givenAt, now)}`}
                control={
                  <Button
                    size="xs"
                    variant="outline"
                    aria-label={`${isOfThread ? "Delete" : "Revoke"}: ${name}`}
                    disabled={takeSecretBack.isPending}
                    onClick={() => {
                      takeSecretBack.mutate({ threadId, ref }, { failed: SHOWN_HERE });
                    }}
                  >
                    {isOfThread ? "Delete" : "Revoke"}
                  </Button>
                }
              />
            );
          })}
        </SettingsSection>
      )}
      <Problem error={takeSecretBack.error} />
      <Problem error={error} />
    </>
  );
}

export const permissionsPage: OwnPage = {
  name: "permissions",
  title: "Permissions",
  isByPlace: true,
  icon: StampIcon,
  words: "access allowed allow ask",
  formerly: { approvals: PARTS.byHand.id },
  // Those of secrets and of others are there only once there are some, and that of approvers while there are any.
  parts: [UNANSWERED, PARTS.level, PARTS.policies, PARTS.byHand],
  Things: thingsOf(
    () => ({
      levels: useLevels(),
      policies: usePolicies(),
      said: useSaidByHand().data,
      given: useGivenSecrets().data,
      mayAsk: useMayAsk().data,
      approvers: useApprovers(),
      hasApprover: useHasApprover(),
    }),
    ({ levels, policies, said = [], given = [], mayAsk = [], approvers, hasApprover }) => [
      ...(approvers.length === 0 ? [] : [{ ...PARTS.approver, key: PARTS.approver.id }]),
      ...(hasApprover ? [{ ...INSTRUCTIONS, key: INSTRUCTIONS.id }] : []),
      ...[...choosable(levels), BASIC_POLICY, ...policies].map(({ id, name }) => ({ key: id, title: name })),
      ...said.map(({ id, thing }) => ({ key: id, title: showHidden(describeThing(thing, calledServer)) })),
      ...(mayAsk.length === 0 ? [] : [{ ...PARTS.mayAsk, key: PARTS.mayAsk.id }]),
      ...mayAsk.map(({ id, name, words }) => ({ key: id, title: `${name}: ${words}` })),
      ...(given.length === 0 ? [] : [{ ...PARTS.given, key: PARTS.given.id }]),
    ],
  ),
  body: Permissions,
};
