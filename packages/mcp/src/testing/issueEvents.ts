import { fromJsonSchema } from "@modelcontextprotocol/server";
import { EventsExtension } from "@modelcontextprotocol/server/ext/events";
import type { WebhookSender } from "@modelcontextprotocol/server/ext/events";
import { nodeWebhookSender } from "@modelcontextprotocol/server/ext/events/node";

interface Issue {
  readonly eventId: string;
  readonly timestamp?: string;
  readonly data: Record<string, unknown>;
}

interface IssueEventsOptions {
  /** An address that it may post to. Without one it has no webhooks. */
  readonly receiver?: string | undefined;
  readonly webhookSender?: WebhookSender;
  /** What the argument `project` is, in JSON Schema. */
  readonly project?: object;
  /** Whether somebody who gave this project hears of an issue. */
  readonly isHeard?: (data: Issue["data"], project: string | undefined) => boolean;
}

/**
 * The event `issue.opened` of an MCP server for tests. It keeps its issues, so that clients can go on from where they
 * were, until it is to forget them.
 */
export function makeIssueEvents({
  receiver,
  webhookSender = nodeWebhookSender(),
  project = { type: "string" },
  isHeard = () => true,
}: IssueEventsOptions = {}) {
  const issues: Array<Issue> = [];
  /** Issues before this one are forgotten. */
  let first = 0;
  const extension = new EventsExtension({
    checkIntervalMs: 50,
    getPrincipal: () => "me",
    ...(receiver === undefined
      ? {}
      : {
          webhookTtlMs: 60_000,
          webhookSender,
          trustedOrigins: [receiver],
          webhookRetryDelaysMs: Array.from({ length: 100 }, () => 100),
        }),
  });
  extension.registerEvent("issue.opened", {
    description: "An issue was opened.",
    inputSchema: fromJsonSchema<{ project?: string }>({ type: "object", properties: { project } }),
    payloadSchema: fromJsonSchema<Record<string, unknown>>({ type: "object" }),
    check: (_context, asked, cursor) => {
      const from = cursor === null ? issues.length : Number(cursor);
      return {
        events: issues.slice(Math.max(from, first)).filter(({ data }) => isHeard(data, asked.project)),
        cursor: String(issues.length),
        truncated: from < first,
        nextPollMs: 50,
      };
    },
  });
  return {
    extension,
    issues,
    /** Forgets what happened so far. */
    forget: () => {
      first = issues.length;
    },
  };
}
