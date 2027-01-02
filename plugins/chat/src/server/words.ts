import { AUTHORS, looseFiles } from "@loft/domain/Citation";
import type { Citation } from "@loft/domain/Citation";
import { isLeave } from "@loft/domain/Request";
import type { Answer, Ask, Ending, Question, RequestId } from "@loft/domain/Request";
import type { ThreadId } from "@loft/domain/Thread";
import { isForTaking } from "@loft/domain/accessWords";
import { canBeRemembered } from "@loft/domain/KeyUse";
import type { KeyUse } from "@loft/domain/KeyUse";
import type { ProjectId } from "@loft/domain/Project";
import * as Excerpt from "@loft/utils/Excerpt";
import type { Descriptor } from "effect/chat/ChatAdapter";
import { Button } from "effect/chat/ChatUi";
import type { Action as ChatAction, LinkButton } from "effect/chat/ChatUi";
import type { ApprovalWords, PersonsAnswer } from "@loft/plugin/server/Person";

import { asItIs, linesAsTheyAre } from "./asItIs.ts";

// What a chat shows of something that waits for the person.

const ANSWER = "chat-answer";
const LONGEST_LABEL = 70;
/** Of a detail that does not fit as a whole. */
const LONGEST_CUT = 1500;
/** What a message has to have room for beside its text: the buttons, and how it ended. */
const ROOM_FOR_REST = 1000;
const NOT_WHOLE = "This is too long to show in full here, so you can only allow it in Loft.";
const HAS_PICTURES = "Pictures go with it. Open Loft to look at them and to allow it.";

/** What a press says, by its place among the buttons. */
interface Offer {
  readonly label: string;
  readonly style?: Button["style"];
  readonly answer: PersonsAnswer;
}

/** A question that one press answers. */
const pressable = (ask: Ask): Question | undefined => {
  const [question, ...more] = ask._tag === "Questions" ? ask.questions : [];
  return question !== undefined && more.length === 0 && !question.several && question.choices.length > 0
    ? question
    : undefined;
};

/** A host by its fingerprint alone is nothing to be allowed for good from a chat: whoever compares it is in Loft. */
const isForKnownHost = (use: KeyUse): boolean => canBeRemembered(use) && (use._tag !== "SignIn" || use.host !== null);

/** What can be answered in a chat. All else is answered in Loft, and a secret is never asked for anywhere else. */
export const offersOf = (ask: Ask, always: ProjectId | undefined): ReadonlyArray<Offer> => {
  switch (ask._tag) {
    case "Approval": {
      const [things] = ask.asked?.steps ?? [];
      return [
        { label: "Allow once", style: "primary", answer: { _tag: "Approved" } },
        { label: "Decline", style: "danger", answer: { _tag: "Declined" } },
        // As in the app. What is brought in stays anyway, and for whom is said there.
        ...(always !== undefined &&
        things !== undefined &&
        !isForTaking(ask.action) &&
        (ask.key === undefined || isForKnownHost(ask.key.use))
          ? [
              {
                label: "Always in this project",
                answer: {
                  _tag: "Approved" as const,
                  longer: {
                    things,
                    place: { _tag: "Project" as const, projectId: always },
                    lasting: { _tag: "Good" as const },
                  },
                },
              },
            ]
          : []),
      ];
    }
    case "Questions": {
      const choices = pressable(ask)?.choices ?? [];
      return [
        ...choices.map(({ label }): Offer => ({
          label,
          answer: { _tag: "Said", said: [{ chosen: [label] }] },
        })),
        { label: "You decide", answer: { _tag: "YouDecide" } },
      ];
    }
    case "Form":
    case "Visit":
    case "Credential":
    case "Install":
    case "Change":
      return [];
  }
};

const quoted = (text: string): string => text.replaceAll(/^/gm, "> ");

/** Of words that stand above a question. All of them are in Loft. */
const LONGEST_CITED = 500;
/** Which thread they are from is not said, as others may read it there. */
const citedText = ({ who, words, files = [] }: Citation): string =>
  `${AUTHORS[who]}: ${[
    ...(words === "" && files.length > 0
      ? []
      : [words === "" ? "see it in Loft" : asItIs(Excerpt.start(words, LONGEST_CITED))]),
    ...files.map(({ name }) => asItIs(name)),
  ].join(", ")}`;

const questionText = ({ question, choices, along = {} }: Question): string =>
  [
    ...(along.citations ?? []).map(citedText),
    ...(along.captures ?? []).map(({ title }) => asItIs(title)),
    ...looseFiles(along).map(({ name }) => asItIs(name)),
    quoted(question),
    ...choices.map(({ label, means }) => `- ${label}${means === undefined ? "" : `: ${means}`}`),
  ].join("\n");

interface AskedFor {
  readonly title: string;
  /** What an approval is for, with all that is not Loft's own as `asItIs` writes it. */
  readonly about: ApprovalWords | undefined;
  /** Who else than the person has the agent work, by name: that decides what one says. */
  readonly askedBy?: ReadonlyArray<string> | undefined;
  /** Whether its agent went on without an answer, or had done so before with something like it: `leftWords`. */
  readonly left?: ReadonlyArray<string> | undefined;
  /** What other threads are called, as far as whoever reads it there may know. */
  readonly titles?: ReadonlyMap<ThreadId, string> | undefined;
  /** Whether only the person reads it there, so that what the agent goes by can be told, and why an approver was not sure. */
  readonly isForPerson?: boolean;
}

const LONGEST_TITLE = 150;
const titled = (title: string) => asItIs(Excerpt.start(Excerpt.line(title), LONGEST_TITLE));
/** The threads whose level alone has it asked. */
export const becauseOf = (ask: Ask) => (isLeave(ask) ? (ask.asked?.because ?? []) : []);
const becauseText = (ask: Ask, titles: AskedFor["titles"]): ReadonlyArray<string> => {
  const all = becauseOf(ask).map(({ threadId, level }) => {
    const title = threadId === null ? undefined : titles?.get(threadId);
    return `${title === undefined ? "another thread" : titled(title)} has ${asItIs(level)}`;
  });
  return all.length === 0 ? [] : [`Asked because ${all.join(" and ")}.`];
};

interface Shown {
  readonly text: string;
  /** Whether the person sees all of it there. Nobody allows what they cannot see. */
  readonly isWhole: boolean;
}
const whole = (...parts: ReadonlyArray<string>): Shown => ({ text: parts.join("\n\n"), isWhole: true });

/** What waits for the person. */
export const shownOf = (
  ask: Ask,
  { title, about, askedBy, titles, left = [], isForPerson = false }: AskedFor,
  { limits, measure }: Pick<Descriptor, "limits" | "measure">,
): Shown => {
  const head = [
    titled(title),
    ...(askedBy === undefined ? [] : [`The agent works for ${askedBy.map(asItIs).join(", ")}.`]),
    ...becauseText(ask, titles),
    ...left,
  ].join("\n");
  switch (ask._tag) {
    case "Approval": {
      const { detail } = ask.action;
      const { does = "", about: subject, startsIn, account = [], doubt, unsure, hostKey, files = [], at } = about ?? {};
      const known = [
        ...(startsIn === undefined ? [] : [startsIn]),
        ...(subject === undefined ? [] : [`About: ${subject}`]),
        ...account.map(([name, value]) => `${name}: ${value}`),
        ...(doubt === undefined ? [] : [doubt]),
        // It may be in words that the person wrote elsewhere.
        ...(unsure === undefined || !isForPerson ? [] : [`Why you're asked: ${unsure}`]),
        ...(hostKey === undefined ? [] : [`Host key: ${hostKey}`]),
        ...(files.length === 0 ? [] : [`One of: ${files.join(", ")}`]),
        ...(at === undefined ? [] : [`At: ${at}`]),
        ...(isForPerson ? (ask.asked?.goesBy ?? []) : []).map((one) => `The agent goes by: ${citedText(one)}`),
      ];
      const label = ask.key === undefined ? "In the agent’s words:" : "The command:";
      const withDetail = (text: string) => [
        head,
        `Allow the agent to ${does}?`,
        ...known,
        ...(text === "" ? [] : [label, linesAsTheyAre(text)]),
      ];
      const fits = ({ text }: Shown) => measure(text) + ROOM_FOR_REST <= limits.messageLength;
      const { pictures = [] } = ask;
      const all = whole(...withDetail(detail), ...(pictures.length === 0 ? [] : [HAS_PICTURES]));
      if (fits(all)) {
        return { ...all, isWhole: pictures.length === 0 };
      }
      const cut = whole(...withDetail(Excerpt.counted(detail, LONGEST_CUT)), NOT_WHOLE);
      return { ...(fits(cut) ? cut : whole(head, NOT_WHOLE)), isWhole: false };
    }
    case "Questions":
      return whole(head, ...ask.questions.map(questionText));
    case "Form":
    case "Visit": {
      const locked = ask._tag === "Visit" ? ask.unlock?.title : undefined;
      const words =
        locked === undefined
          ? "The agent needs something you can only give in Loft."
          : `${asItIs(locked)} is locked. Open Loft to unlock it.`;
      return whole(head, words);
    }
    case "Install":
      return whole(head, "The agent wants to add something to Loft itself. Allow or decline this in Loft.");
    case "Change":
      return whole(
        head,
        "The agent proposes a change to settings of Loft. Look at it in Loft, where you can also make it.",
      );
    case "Credential":
      return whole(head, "The agent needs a credential. Give it in Loft, never here.");
  }
};

interface Offering {
  readonly always: ProjectId | undefined;
  readonly isWhole: boolean;
}
/** What can be pressed. Each keeps its ID, whichever others are there. */
const pressesOf = (ask: Ask, { always, isWhole }: Offering) =>
  offersOf(ask, always)
    .map((offer, index) => ({ id: `${ANSWER}-${index}`, offer }))
    .filter(({ offer }) => isWhole || offer.answer._tag !== "Approved");

/** The buttons of it, as many as the service takes. What cannot be said with these is said in Loft, where a link leads. */
export const actionsOf = (
  ask: Ask,
  requestId: RequestId,
  { link, ...offering }: Offering & { readonly link: LinkButton },
  { limits: { actionsPerMessage = 5 }, capabilities }: Descriptor,
): ReadonlyArray<ChatAction> => {
  const presses = capabilities.has("buttons") ? pressesOf(ask, offering) : [];
  const fits = presses.length < actionsPerMessage;
  const isSaidHere =
    fits && presses.length > 0 && ((ask._tag === "Approval" && offering.isWhole) || pressable(ask) !== undefined);
  return [
    ...(fits ? presses : presses.slice(-1)).map(({ id, offer: { label, style } }) =>
      Button.make({
        id,
        label: Excerpt.start(label, LONGEST_LABEL),
        value: requestId,
        ...(style === undefined ? {} : { style }),
      }),
    ),
    ...(isSaidHere ? [] : [link]),
  ];
};

/** What the button with an ID says, for what is asked. */
export const answerOf = (ask: Ask, id: string, offering: Offering): PersonsAnswer | undefined =>
  pressesOf(ask, offering).find((one) => one.id === id)?.offer.answer;

const chosenIn = (answer: Extract<Answer, { readonly _tag: "Said" }>) =>
  answer.said.flatMap(({ chosen }) => chosen).join(", ");

/** How it ended, wherever it was answered. */
export const endOf = (ending: Ending | null): string => {
  switch (ending?._tag) {
    case "Approved":
      return "**Allowed.**";
    case "Declined":
      return "**Declined.**";
    case "YouDecide":
      return "**The agent decides.**";
    case "Said":
      return chosenIn(ending) === "" ? "**Answered in Loft.**" : `**Answered:** ${asItIs(chosenIn(ending))}`;
    case "Filled":
    case "Visited":
    case "Given":
    case "Changed":
      return "**Done in Loft.**";
    case "Outdated":
      return "**Nothing was changed.**";
    case "Withdrawn":
    case undefined:
      return "**This is not asked any more.**";
  }
};
