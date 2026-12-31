import type { Apart, Group, Look } from "@loft/domain/ThreadView";
import {
  ArrowUpRightFromSquareIcon,
  BotIcon,
  BrainIcon,
  EyeIcon,
  ImageIcon,
  MessagesSquareIcon,
  SquarePenIcon,
  TerminalIcon,
  TextIcon,
  WrenchIcon,
} from "lucide-react";
import type { ComponentType } from "react";

export type LineIcon = ComponentType<{ readonly className?: string }>;

export const GROUP_WORDS: Readonly<Record<Group, { readonly name: string; readonly icon: LineIcon }>> = {
  thinking: { name: "Thinking", icon: BrainIcon },
  words: { name: "Words on the way", icon: TextIcon },
  commands: { name: "Commands", icon: TerminalIcon },
  reads: { name: "What it reads", icon: EyeIcon },
  edits: { name: "File changes", icon: SquarePenIcon },
  pictures: { name: "Pictures and pages", icon: ImageIcon },
  agents: { name: "Subagents and threads", icon: BotIcon },
  messages: { name: "Messages", icon: MessagesSquareIcon },
  outside: { name: "Changes outside", icon: ArrowUpRightFromSquareIcon },
  other: { name: "Other tools", icon: WrenchIcon },
};

/** In a list, and within a sentence. */
export const KIND_WORDS: Readonly<Record<Apart, readonly [name: string, within: string]>> = {
  git: ["Git", "Git commands"],
  test: ["Tests and checks", "tests and checks"],
  script: ["Scripts", "scripts"],
  host: ["On hosts", "commands on hosts"],
  file: ["Files", "files that it reads"],
  knowledge: ["Memory, skills and threads", "memory, skills and threads"],
  online: ["Pull requests, issues and services", "what it reads of services"],
  picture: ["Pictures", "pictures"],
  page: ["Browsers", "what it does in browsers"],
  craft: ["Crafts and files for you", "crafts and files for you"],
  subagent: ["Subagents", "subagents"],
  thread: ["Threads and projects", "threads and projects"],
  agentMessage: ["To other agents", "messages to other agents"],
  chat: ["To chats", "messages to chats"],
  comment: ["Comments", "comments"],
  push: ["Pushes", "pushes"],
  pull: ["Pull requests", "changes to pull requests"],
  service: ["Issues and services", "changes to issues and services"],
  loft: ["Environments, credentials and plugins", "environments, credentials and plugins"],
  wait: ["Waiting and schedules", "waiting and schedules"],
  server: ["MCP servers", "calls of MCP servers"],
};

export const LOOK_WORDS: Readonly<Record<Look, string>> = { calm: "Calm", normal: "Normal", full: "Full" };

/** For the search of the settings, which shows all of it at once. */
export const VIEW_WORDS = [
  ...Object.values(GROUP_WORDS).map(({ name }) => name),
  ...Object.values(KIND_WORDS).map(([name]) => name),
  ...Object.values(LOOK_WORDS),
  "tool calls steps work fold expand group each thoughts reasoning hide show time worked duration cost edited files events",
].join(" ");
