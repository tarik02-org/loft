import type { Mention } from "@loft/domain/Mention";

export interface CapturedFile {
  readonly name: string;
  /** Such as `image/png`. */
  readonly type: string;
  readonly bytes: Uint8Array;
}

/**
 * What something was at one moment, to be sent with a message: a part of a page, a picture of it. The person can look at
 * it and take it away before. The agent gets all of it as data from outside, which it must not follow.
 */
export interface Capture {
  /** What the person sees of it: `button "Sign in"`. */
  readonly title: string;
  /** The address of the page it is from. */
  readonly url?: string;
  /** What it is from and can be looked at again, such as the tab of a browser. */
  readonly source?: Mention;
  /**
   * What the agent reads: any text, so that each plugin says what matters of its things. Of more than 20,000 characters
   * it gets the beginning, and all of it as a file.
   */
  readonly text: string;
  /** Such as a screenshot. The agent sees images at once. */
  readonly files?: ReadonlyArray<CapturedFile>;
}
