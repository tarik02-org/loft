import { describeApproval } from "@loft/domain/keyWords";
import type { PluginAction } from "@loft/domain/Access";
import type { AskedKind, CredentialAsk } from "@loft/domain/CredentialAsk";
import { withPlainMentions } from "@loft/domain/Mention";
import type { ProjectId } from "@loft/domain/Project";
import { placeWanted } from "@loft/domain/Request";
import type { Ask, ChangePlace, Ending, Installed, LeaveAnswer, LeaveAsk, Said } from "@loft/domain/Request";
import { describeSource } from "@loft/domain/Update";

import * as Excerpt from "@loft/utils/Excerpt";

import { placeOf } from "#/requests/credentialFit.ts";
import { givenIn } from "#/requests/given.ts";
import { lastingInWords } from "#/requests/longer.ts";

export type AskOf<Tag extends Ask["_tag"]> = Extract<Ask, { readonly _tag: Tag }>;
export type EndingOf<Tag extends Ending["_tag"]> = Extract<Ending, { readonly _tag: Tag }>;

/** A web page's address with its host; nothing for any other address, which a browser could run instead of open. */
export function pageOf(address: string): { readonly href: string; readonly host: string } | undefined {
  const url = URL.parse(address);
  return url !== null && (url.protocol === "https:" || url.protocol === "http:")
    ? { href: url.href, host: url.host }
    : undefined;
}

const SECRETS: Readonly<Record<AskedKind, string>> = {
  secret: "a token",
  login: "a user name and a password",
  ssh: "an SSH key",
  age: "an age key",
  gpg: "a GPG key",
};
/** What an agent asks for, in a few words: `a token for GitHub`. */
export function describeSecret(ask: CredentialAsk): string {
  const place = placeOf(ask);
  return `${SECRETS[ask.kind]}${place === undefined ? "" : ` for ${place}`}`;
}

/** What questions are about, in a line: one is asked as it is, and several by their names. */
const aboutQuestions = ({ questions }: AskOf<"Questions">): string =>
  questions.length === 1 ? (questions[0]?.question ?? "") : questions.map(({ name }) => name).join(", ");

/** `Project Harbour`, and everywhere as it is. */
export const placeInWords = ({ at, name }: Pick<ChangePlace, "at" | "name">): string =>
  at._tag === "Everywhere" ? name : `${at._tag} ${name}`;

const ofBuild = (isApp: boolean) => `build of ${isApp ? "the app" : "Loft"}`;
const askedToInstall = (of: Installed): string => {
  if (of._tag === "Build") {
    return `Run this ${ofBuild(of.isApp)}?`;
  }
  const plugin = `“${of.name}” ${of.version}`;
  return of.before === null ? `Add ${plugin} to Loft?` : `Replace ${of.before} with ${plugin}?`;
};
/** After "allowed it to". */
const describeInstall = (of: Installed): string =>
  of._tag === "Build"
    ? `run its ${ofBuild(of.isApp)} (${describeSource(of)})`
    : `add its plugin ${of.name} ${of.version}`;

/** What a person is asked, in a line. */
export function asked(ask: Ask, actions: ReadonlyArray<PluginAction>): string {
  switch (ask._tag) {
    case "Approval":
      return ask.letter === undefined
        ? `Allow the agent to ${describeApproval(ask, actions)}?`
        : `Send this as you in ${ask.letter.service}?`;
    case "Questions":
      return aboutQuestions(ask);
    case "Form":
      return `${ask.from} asks you`;
    case "Credential":
      return `The agent needs ${describeSecret(ask)}`;
    case "Install":
      return askedToInstall(ask.of);
    case "Change":
      return `Change “${ask.of.title}”?`;
    case "Visit":
      return ask.unlock === undefined
        ? `${ask.from} asks you to open a page`
        : `Unlock ${ask.unlock.title} to continue?`;
  }
}

/** The first thing that it says of what it is about, in a line; nothing where `asked` says it all. */
export function aboutAsk(ask: Ask): string | undefined {
  switch (ask._tag) {
    case "Approval": {
      const { action, about, letter } = ask;
      if (letter !== undefined) {
        return Excerpt.line(`${letter.to}: ${action.detail}`);
      }
      if (about !== undefined) {
        return Excerpt.line(about);
      }
      const given = givenIn(action);
      const said =
        given === undefined ? action.detail : Object.values(given).find((value) => typeof value === "string");
      return said === undefined || said.trim() === "" ? undefined : Excerpt.line(said);
    }
    case "Form":
    case "Visit":
      return ask.message === "" ? undefined : Excerpt.line(ask.message);
    case "Credential":
      return ask.purpose === "" ? undefined : Excerpt.line(ask.purpose);
    case "Install":
      return Excerpt.line(ask.what);
    case "Change":
      return Excerpt.line(`${ask.of.value}: ${ask.why}`);
    case "Questions":
      return undefined;
  }
}

/** What a person says to a question: what they chose, and their own words. */
export const saidText = ({ chosen, words }: Said): string =>
  [
    ...(chosen.length === 0 ? [] : [chosen.join(", ")]),
    ...(words === undefined ? [] : [withPlainMentions(words)]),
  ].join(" · ");

/** Who answered, for the person: they themselves, or a program by the name of its access. */
const whoIn = (answer: Ending): string =>
  answer._tag === "Withdrawn" || answer.access === undefined ? "You" : answer.access;

const describeEnd = (ask: AskOf<"Questions">, answer: Ending): string => {
  const about = aboutQuestions(ask);
  switch (answer._tag) {
    case "Said":
      return ask.questions
        .map(({ name }, index) => `${name}: ${saidText(answer.said[index] ?? { chosen: [] }) || "the files"}`)
        .join("\n");
    case "Declined":
      return `${whoIn(answer)} didn't answer: ${about}${answer.note === undefined ? "" : ` · ${answer.note}`}`;
    case "Withdrawn":
      return `${{ agent: "Withdrawn by the agent", time: "Not answered in time", stop: "Ended without an answer" }[answer.by]}: ${about}`;
    // The others are answers to other kinds of requests.
    case "YouDecide":
    case "Approved":
    case "Filled":
    case "Visited":
    case "Given":
    case "Changed":
    case "Outdated":
      return `${whoIn(answer)} left it to the agent: ${about}`;
  }
};

/** What people call who has decided, within a sentence: `the small model`. A name of its own stays as it is. */
export const deciderIn = ({ access, approver }: LeaveAnswer): string => {
  if (approver === undefined) {
    return access ?? "you";
  }
  const { name } = approver;
  return /^\p{Lu}\p{Ll}*(?: \p{Ll}+)+$/u.test(name) ? `the ${name.charAt(0).toLowerCase()}${name.slice(1)}` : name;
};

/** Those where the row of the call says what is done. All else is something that the call needs besides. */
const IS_CALL: ReadonlySet<string> = new Set([
  "command.run",
  "command.type",
  "tool.call",
  "server.call",
  "file.read",
  "file.write",
]);
/** After "Allowed to". */
export const leaveInWords = (ask: LeaveAsk, actions: ReadonlyArray<PluginAction>): string =>
  ask._tag === "Install"
    ? describeInstall(ask.of)
    : ask.letter === undefined
      ? describeApproval(ask, actions)
      : `send as you to ${ask.letter.to}`;

interface Around {
  readonly actions: ReadonlyArray<PluginAction>;
  /** What the row of the call says, where that is known. */
  readonly label?: string | undefined;
  readonly projectNamed: (id: ProjectId) => string | undefined;
  /** Whether its agent had gone on without it. */
  readonly isLate?: boolean;
}
/** Leave that was given or not, in a line: what it was for, and who decided it. */
export function describeLeave(
  ask: LeaveAsk,
  answer: LeaveAnswer,
  { actions, label, projectNamed, isLate = false }: Around,
): { readonly title: string; readonly by: string } {
  const word = answer._tag === "Declined" ? "Not allowed" : "Allowed";
  const isOfCall = ask._tag === "Approval" && ask.letter === undefined && IS_CALL.has(ask.action.kind);
  const lasting = answer.longer === undefined ? "" : `, ${lastingInWords(answer.longer, projectNamed)}`;
  return {
    title: isOfCall && label !== undefined ? `${word} · ${label}` : `${word} to ${leaveInWords(ask, actions)}`,
    by: `${answer.approver?.asked === undefined ? "" : `for ${answer.approver.asked.name} `}by ${deciderIn(answer)}${isLate ? " later" : ""}${lasting}`,
  };
}

const describeChange = (ask: AskOf<"Change">, answer: Ending, note: string): string => {
  const { title, value } = ask.of;
  switch (answer._tag) {
    case "Changed": {
      const place = placeWanted(ask, answer.at);
      return `${whoIn(answer)} agreed to change “${title}” to ${value}${place === undefined ? "" : ` · ${placeInWords(place)}`}${answer.isUndone ? " · undone" : ""}`;
    }
    case "Outdated":
      return `“${title}” had been changed since it was proposed, so nothing was changed`;
    // The others are answers to other kinds of requests.
    case "Declined":
    case "Approved":
    case "Filled":
    case "Visited":
    case "Given":
    case "Said":
    case "YouDecide":
    case "Withdrawn":
      return `${whoIn(answer)} didn't change “${title}”${note}`;
  }
};

/** What the person did, in a line, or in one for each question. Of leave `describeLeave` says it. */
export function describeAnswer(ask: Exclude<Ask, LeaveAsk>, answer: Ending): string {
  const note = answer._tag === "Declined" && answer.note !== undefined ? `: ${answer.note}` : "";
  const declined = answer._tag === "Declined";
  switch (ask._tag) {
    case "Form":
      return declined
        ? `${whoIn(answer)} didn't answer ${ask.from}${note}`
        : `${whoIn(answer)} answered ${ask.from}: ${ask.message}`;
    case "Credential":
      return declined
        ? `${whoIn(answer)} didn't give the agent ${describeSecret(ask)}${note}`
        : `${whoIn(answer)} gave the agent ${answer._tag === "Given" ? answer.ref.slice(answer.ref.indexOf("/") + 1) : "a credential"}${placeOf(ask) === undefined ? "" : ` for ${placeOf(ask)}`}`;
    case "Visit": {
      if (ask.unlock !== undefined) {
        const { title } = ask.unlock;
        return declined ? `${whoIn(answer)} didn't unlock ${title}${note}` : `${whoIn(answer)} unlocked ${title}`;
      }
      const place = pageOf(ask.url)?.host ?? ask.url;
      return declined
        ? `${whoIn(answer)} didn't open ${place} for ${ask.from}${note}`
        : `${whoIn(answer)} opened ${place} for ${ask.from}`;
    }
    case "Change":
      return describeChange(ask, answer, note);
    case "Questions":
      return describeEnd(ask, answer);
  }
}
