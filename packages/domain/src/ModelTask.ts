/** Something that a model does for Loft or a plugin beside what people talk of with agents, such as titles. */
export interface ModelTask {
  /** `<plugin>/<what>`: settings know its model by that, so it stays. */
  readonly name: string;
  /** What people read: `Automatic titles`. */
  readonly title: string;
  /**
   * An agent works at it, in a thread of its own. Where nobody says a model for it, it has that of new threads, and not
   * the one for small things.
   */
  readonly isThread?: true;
}
