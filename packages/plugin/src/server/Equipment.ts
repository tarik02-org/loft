import type { CredentialRef } from "@loft/domain/Credential";
import type { PluginId } from "@loft/domain/Plugin";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import type { Zones } from "@loft/domain/Zones";
import * as FreeName from "@loft/utils/FreeName";
import type * as Effect from "effect/Effect";

import { Opening } from "../Opening.ts";

/** Something of the plugin that threads can work with, such as an account: one of Loft's equipment. */
export interface PluginInstance {
  /** The plugin's ID, or that of one that needs it. Settings name all of a kind by it: `github/*`. */
  readonly kind: PluginId;
  /** The kind for people: `GitHub account`. */
  readonly kindName: string;
  /** One in its kind, which settings and agents go by, and so for as long as it is there. */
  readonly name: string;
  /** What agents may use it for, on one line. */
  readonly about: string;
  /** What people read in place of that, where it is worded for agents: `aperture.example · Loft bot`. */
  readonly shownAs?: string;
  /** What it is signed in with, if it is: the keychain shows it as a user of that. */
  readonly credential: CredentialRef | null;
  /** The zones that it is in. Without them, those of its credential. */
  readonly zones?: Zones;
  /** Those of its kind that settings can speak of together with it, as people call them: `Production`. */
  readonly group?: string;
  /**
   * Set where nobody has trusted the host key of it, or of what it is reached through. A call that did not reach it for
   * that fails with its ref as `untrusted`, and the person gets the `Trust` of its look.
   */
  readonly isUntrusted?: boolean;
  /** Why it does not work now, as far as that is known. */
  readonly problem: string | null;
  /** The key of its row on the plugin's page of the settings. */
  readonly row: string;
  /** That page, where the plugin has several: the `id` of its `Connections`. */
  readonly page?: PluginId;
}

export interface PluginInstances {
  readonly list: Effect.Effect<ReadonlyArray<PluginInstance>>;
  /** Gives the one of the row another name. Loft moves what settings and threads say of it. */
  readonly rename?: (row: string, name: string) => Effect.Effect<void>;
}

/** One of the plugin's instances that a thread has now. */
export interface InstanceHere {
  readonly kind: PluginId;
  readonly name: string;
  readonly row: string;
  /** Whether settings say that it is the one that is meant of its kind. */
  readonly isMain: boolean;
}

/** A name for an instance, as close to a text as names can be, and none of those that are taken. */
export const instanceName = (text: string, taken: ReadonlyArray<string>): string => {
  const name = text.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[^A-Za-z0-9]+|-+$/g, "") || "account";
  return FreeName.among(new Set(taken), name);
};

/**
 * What threads can work with, one by one: accounts, servers. Zones, settings, the menu by the message field and `equip`
 * come from Loft, and so does what the keychain says of their credentials. A plugin that adds these has its tools offered
 * only while there is one, and asks here which a thread has: `docs/plugins/providers.md`.
 */
export class Equipment extends Opening<
  Equipment,
  PluginInstances,
  {
    /**
     * Those that agents of a thread may use now, or without one those that any thread of the project has. The main one of each kind first, and then by their names. Ask at every call: a person
     * may have sent one away.
     */
    readonly here: (id: ProjectId, threadId?: ThreadId) => Effect.Effect<ReadonlyArray<InstanceHere>>;
    /** Those, and the ones that an agent could take: neither Off nor sent away. In the same order. */
    readonly reachable: (id: ProjectId, threadId?: ThreadId) => Effect.Effect<ReadonlyArray<InstanceHere>>;
    /** Those, and the ones that a person may use there: these come in as they do. In the same order. */
    readonly within: (id: ProjectId) => Effect.Effect<ReadonlyArray<InstanceHere>>;
    /** A person began to use the one of the row there, and so agents have it too. */
    readonly bring: (id: ProjectId, row: string) => Effect.Effect<void>;
    /** To be called as one gets another name by a form of the plugin: what settings and threads say of it moves. */
    readonly renamed: (instance: Pick<InstanceHere, "kind" | "name">, name: string) => Effect.Effect<void>;
    /** To be called as one is deleted: what settings and threads say of it goes too. */
    readonly forget: (
      instance: Pick<InstanceHere, "kind" | "name"> & {
        /** Its tools name what is in it behind its name, `home/shop/web`, and have it as a group: that goes too. */
        readonly hasParts?: true;
      },
    ) => Effect.Effect<void>;
  }
>()("@loft/plugin/server/Equipment") {}
