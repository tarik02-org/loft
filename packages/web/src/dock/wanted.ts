import type { FileAddress } from "@loft/domain/FilePlace";
import type { CommentedLines } from "@loft/domain/LineComment";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import { makeWanted } from "@loft/plugin/client/wanted";
import type { LINES } from "@loft/plugin/client/lineComments";

// Where in a tab the person is to be led.

/** The line that a tab with a file is to go to, by the ID of the tab. */
export const wantedLine = makeWanted<string, { readonly line: number }>();

/** The heading in a text that it is to go to, in the same way. */
export const wantedHeading = makeWanted<string, { readonly name: string }>();

/** The folder that the tab Files of a project is to show. */
export const wantedFolder = makeWanted<ProjectId, FileAddress>();

/** Threads that somebody came to by an address, each to be shown with what waits there for them. */
export const wantedThread = makeWanted<ThreadId, object>();

/** Lines of changes, wherever those are shown. */
export const wantedLines = makeWanted<typeof LINES, CommentedLines>();

export const wantedTurnFile = makeWanted<string, { readonly path: string; readonly last: number }>();
