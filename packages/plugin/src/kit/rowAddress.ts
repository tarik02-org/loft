import type { PluginTarget } from "@loft/domain/Mention";
import { homeAddress } from "@loft/ui/homeAddress";
import * as UrlPath from "@loft/utils/UrlPath";

/** The address in Loft of a thing that is a row on its plugin's page of the app: `row` of its `MentionLook`. */
export const rowAddress = ({ plugin, id }: Pick<PluginTarget, "plugin" | "id">): string =>
  UrlPath.make`${UrlPath.raw(homeAddress())}/pages/${plugin}?row=${id}`;
