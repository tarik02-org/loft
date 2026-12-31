import type { Person, Status } from "@loft/plugin-coding/contract/Forge";
import * as Schema from "effect/Schema";

// What Jira says of issues, as far as Loft reads it. The client leaves all of it open, as a project may have any fields.

const maybe = <S extends Schema.Top>(schema: S) => Schema.optional(Schema.NullOr(schema));

export const User = Schema.Struct({
  /** Of Cloud. */
  accountId: maybe(Schema.String),
  accountType: maybe(Schema.String),
  /** Of a Data Center, where people are known by the name, which may be changed. The key stays. */
  name: maybe(Schema.String),
  key: maybe(Schema.String),
  displayName: maybe(Schema.String),
  emailAddress: maybe(Schema.String),
  avatarUrls: maybe(Schema.Record(Schema.String, Schema.String)),
});
export type User = typeof User.Type;

const StatusField = Schema.Struct({
  name: Schema.String,
  statusCategory: maybe(Schema.Struct({ key: Schema.String })),
});
type StatusField = typeof StatusField.Type;

const Named = Schema.Struct({ name: Schema.String });
const Related = Schema.Struct({
  key: Schema.String,
  fields: Schema.Struct({ summary: maybe(Schema.String), status: maybe(StatusField) }),
});
export type Related = typeof Related.Type;

const Fields = Schema.Struct({
  summary: maybe(Schema.String),
  status: StatusField,
  issuetype: maybe(Named),
  priority: maybe(Named),
  assignee: maybe(User),
  reporter: maybe(User),
  labels: maybe(Schema.Array(Schema.String)),
  created: Schema.String,
  updated: Schema.String,
  description: maybe(Schema.Json),
  parent: maybe(Related),
  subtasks: maybe(Schema.Array(Related)),
  issuelinks: maybe(
    Schema.Array(
      Schema.Struct({
        type: Schema.Struct({ inward: Schema.String, outward: Schema.String }),
        inwardIssue: maybe(Related),
        outwardIssue: maybe(Related),
      }),
    ),
  ),
});
export const FieldNames = Object.keys(Fields.fields);
/** Lists have no use for texts, and for what else an issue speaks of. */
export const ListedNames = FieldNames.filter(
  (name) => !["description", "parent", "subtasks", "issuelinks"].includes(name),
);

const Transition = Schema.Struct({ id: Schema.String, name: Schema.String, to: StatusField });
type Transition = typeof Transition.Type;

export const IssueAnswer = Schema.Struct({
  key: Schema.String,
  fields: Fields,
  transitions: maybe(Schema.Array(Transition)),
});
export type IssueAnswer = typeof IssueAnswer.Type;

export const CommentAnswer = Schema.Struct({
  id: Schema.String,
  author: maybe(User),
  body: maybe(Schema.Json),
  created: Schema.String,
});
export type CommentAnswer = typeof CommentAnswer.Type;

const IssueType = Schema.Struct({ id: Schema.String, name: Schema.String, subtask: maybe(Schema.Boolean) });
/** Cloud and a Data Center have another name for the same list. */
export const IssueTypes = Schema.Struct({
  issueTypes: maybe(Schema.Array(IssueType)),
  values: maybe(Schema.Array(IssueType)),
});

/** Jira writes `+0000`, which not all that read times take. */
export const timeOf = (at: string): number => Date.parse(at.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));

const STAGES: Readonly<Record<string, Status["stage"]>> = { new: "todo", undefined: "todo", done: "done" };
/** Whatever a project calls its status, Jira says which of three kinds it is. */
export const statusOf = ({ name, statusCategory }: StatusField): Status => ({
  name,
  stage: STAGES[statusCategory?.key ?? ""] ?? "doing",
});

/** An app, or a person with an account, here or as a customer. Nothing where Jira does not know it either. */
const BOTS = new Map([
  ["app", true],
  ["atlassian", false],
  ["customer", false],
]);
/** Who it is for good. Of a record that is broken, Cloud says `unknown`. */
export const knownOf = ({ accountId, accountType, key }: User): Person["known"] => {
  const id = accountId ?? key ?? "unknown";
  const isBot = BOTS.get(accountType ?? "");
  return id === "unknown" ? undefined : { id, ...(isBot === undefined ? {} : { isBot }) };
};

/** By the name that Jira shows of them, as it shows no other to everybody. */
export const personOf = (user: User): Person => {
  const { accountId, accountType, name, displayName, avatarUrls } = user;
  const known = knownOf(user);
  return {
    login: displayName ?? name ?? accountId ?? "",
    name: name ?? null,
    avatarUrl: avatarUrls?.["48x48"] ?? null,
    isBot: accountType === "app",
    ...(known === undefined ? {} : { known }),
  };
};
