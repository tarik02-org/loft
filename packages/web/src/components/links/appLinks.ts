import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import { homeAddress } from "@loft/ui/homeAddress";
import * as UrlPath from "@loft/utils/UrlPath";

// Addresses of the app for others to open, under the name that people know it by.

export const threadLink = (id: ThreadId): string => UrlPath.make`${UrlPath.raw(homeAddress())}/threads/${id}`;
export const projectLink = (id: ProjectId): string => UrlPath.make`${UrlPath.raw(homeAddress())}/projects/${id}`;
