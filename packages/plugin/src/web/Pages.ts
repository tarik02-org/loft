import type { ComponentType } from "react";

import { Opening } from "../Opening.ts";
import type { SettingsPage, SettingsTopic } from "./SettingsPage.ts";

/** A page of a plugin, or a part of one, in the place that `at` says. */
export type Page =
  /** In the settings, which have it under the plugin's ID in links. `about` says where people look for it. */
  | (SettingsPage & {
      readonly at: "settings";
      readonly about: SettingsTopic;
      /** Where it stands among those of other plugins, the lowest first. Those without one follow, by their titles. */
      readonly order?: number;
    })
  /**
   * A page of the app, for what people look at or work with, and do not only set once. It has a row in the sidebar as a
   * tab with a `bar` has, and links call it by the plugin's ID, of which there is one. The search of the settings finds
   * what is there.
   */
  | (SettingsPage & {
      readonly at: "app";
      /** Drawn even on the folded row, from what is already known. */
      readonly Mark?: ComponentType;
      /** Count open requests for this action beside the page. */
      readonly approvalsFor?: string;
    })
  /**
   * What has agents work when nobody asks them, in all projects: a view beside these, above the events that threads wait
   * for. The search of the settings finds what is there.
   */
  | (SettingsPage & { readonly at: "projects" });

/** Pages of the plugin. */
export class Pages extends Opening<Pages, Page>()("@loft/plugin/web/Pages") {}
