/** More than a key takes from the page to the menu of the system and back, and less than a person takes to open that. */
const MILLISECONDS = 500;

let last = Number.NEGATIVE_INFINITY;

/** Notes that the page has heard a key and done nothing with it. The system's menu gets it next. */
export const noteLeftAlone = (): void => {
  last = performance.now();
};

/** Whether it was only just so: what the menu tells of now is that key, which means nothing where the person is. */
export const isLeftAlone = (): boolean => performance.now() - last < MILLISECONDS;
