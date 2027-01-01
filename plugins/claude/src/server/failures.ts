import type { SDKAssistantMessageError, TerminalReason } from "@anthropic-ai/claude-agent-sdk";
import { hasNothingLeft, nothingLeft } from "@loft/domain/providerWords";
import type * as Thread from "@loft/domain/Thread";
import { providerFailure } from "@loft/engine/Engine";
import { AGENT_BROKE, PROVIDERS_PLACE } from "@loft/plugin/server/HarnessSessions";

import type { Account } from "./Place.ts";
import type { Result } from "./said.ts";

/** What went wrong with the provider, as the program tells it. */
export interface Trouble {
  /** One of `SDKAssistantMessageError`, or of a program that is newer than its types here. */
  readonly kind: string;
  readonly status: number | null;
  /** In the program's words, which speak of commands that Loft does not have. */
  readonly detail: string;
}

/** What the provider itself said, without the program's words around it. */
const saidBy = ({ detail }: Trouble): string =>
  detail.replace(/^API Error:\s*/, "").replace(/^(?:Request rejected )?\(?\d{3}\)?\s*(?:·\s*)?/, "");

const refused = (trouble: Trouble): string =>
  hasNothingLeft(trouble.detail)
    ? nothingLeft(saidBy(trouble))
    : `The provider refused the request: ${saidBy(trouble)}`;
/** With what the provider said, if it said something. */
const andSaid = (words: string, trouble: Trouble): string => {
  const said = saidBy(trouble);
  return said === "" ? `${words}.` : `${words}: ${said}`;
};

/** For each kind that the program knows, so that a new version of it does not compile until its new ones are here. */
const WORDS: Readonly<Record<SDKAssistantMessageError, (trouble: Trouble) => string>> = {
  authentication_failed: (trouble) =>
    trouble.status === 403
      ? `The provider does not let this API key do that: ${saidBy(trouble)}`
      : `The provider does not accept the API key. Enter another one ${PROVIDERS_PLACE}.`,
  oauth_org_not_allowed: (trouble) => andSaid("The organization of the account may not use the provider so", trouble),
  account_on_hold: (trouble) => andSaid("The provider has put the account of the API key on hold", trouble),
  verification_required: (trouble) => andSaid("The provider first wants the account of the API key verified", trouble),
  cloud_credential_error: (trouble) => andSaid("The provider does not accept what signs in to its cloud", trouble),
  billing_error: () =>
    "The account of the API key has no credit left. Add some at the provider, or choose another model.",
  rate_limit: (trouble) => {
    const said = saidBy(trouble);
    return `The limit of the API key is reached. Try again later.${said === "" ? "" : ` The provider said: ${said}`}`;
  },
  overloaded: () => "The provider has too much to do now. Try again in a while, or choose another model.",
  model_not_found: () => "The provider does not have this model, or the API key may not use it. Choose another one.",
  max_output_tokens: () => "The answer got longer than the model can give.",
  server_error: (trouble) =>
    trouble.status === null
      ? `The provider can't be reached: ${saidBy(trouble)}`
      : `The provider has trouble (${trouble.status}). Try again in a while.`,
  invalid_request: refused,
  unknown: refused,
};
/** What is said otherwise where somebody has signed in, and no key of a provider is used. */
const WORDS_OF_ACCOUNT: Readonly<Record<string, ((trouble: Trouble, account: Account) => string) | undefined>> = {
  authentication_failed: (_trouble, { host }) =>
    `Claude Code is not signed in on ${host}. How to sign in is ${PROVIDERS_PLACE}.`,
  account_on_hold: (trouble) => andSaid("The account is on hold", trouble),
  verification_required: (trouble) => andSaid("The account has to be verified first", trouble),
  billing_error: () => "The account has no credit left. Choose another model.",
  rate_limit: (trouble) => andSaid("The limit of the plan is reached", trouble),
  model_not_found: () => "The account may not use this model. Choose another one.",
};
const isKnown = (kind: string): kind is SDKAssistantMessageError => Object.hasOwn(WORDS, kind);

const KINDS: Readonly<Record<SDKAssistantMessageError, Thread.FailureKind | undefined>> = {
  authentication_failed: "auth",
  oauth_org_not_allowed: "auth",
  account_on_hold: "auth",
  verification_required: "auth",
  cloud_credential_error: "auth",
  billing_error: "quota",
  rate_limit: "rate_limit",
  overloaded: "overloaded",
  server_error: "transient",
  invalid_request: "prompt",
  max_output_tokens: "prompt",
  model_not_found: undefined,
  unknown: undefined,
};

const TOO_LONG: TerminalReason = "prompt_too_long";

export const failureOf = (
  {
    subtype,
    terminal_reason: reason,
    api_error_status: status,
  }: Pick<Result, "subtype" | "terminal_reason" | "api_error_status">,
  trouble: Trouble | undefined,
): Pick<Thread.AssistantItem, "failureKind" | "isUnable"> => {
  if (subtype === "error_max_turns" || subtype === "error_max_budget_usd") {
    return {};
  }
  if (reason === TOO_LONG) {
    return { failureKind: "context_length" };
  }
  if ((reason === "aborted_streaming" && trouble === undefined) || reason === "aborted_tools") {
    return { failureKind: "cancelled" };
  }
  if (reason === "malformed_tool_use_exhausted" || reason === "tool_deferred_unavailable") {
    return { failureKind: "tool" };
  }
  const hint = trouble !== undefined && isKnown(trouble.kind) ? KINDS[trouble.kind] : undefined;
  return providerFailure(trouble?.detail ?? "", trouble?.status ?? status ?? undefined, hint);
};

const troubleWith = (trouble: Trouble, reason: string | undefined, account: Account | undefined): string =>
  reason === TOO_LONG
    ? "This thread is longer than the model can handle. Compact it, or continue in a new thread."
    : ((account === undefined ? undefined : WORDS_OF_ACCOUNT[trouble.kind]?.(trouble, account)) ??
      (isKnown(trouble.kind) ? WORDS[trouble.kind](trouble) : refused(trouble)));

/** Why a turn ended without an answer, for a person. */
export const reasonOf = (
  {
    subtype,
    terminal_reason: reason,
    api_error_status: status = null,
  }: Pick<Result, "subtype" | "terminal_reason" | "api_error_status">,
  trouble: Trouble | undefined,
  account?: Account,
): string => {
  if (subtype === "error_max_turns") {
    return "The agent took too many steps.";
  }
  if (subtype === "error_max_budget_usd") {
    return "The run cost more than it may.";
  }
  return trouble === undefined
    ? AGENT_BROKE
    : troubleWith({ ...trouble, status: trouble.status ?? status }, reason, account);
};
