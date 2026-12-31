// The program tells nobody. It was asked with each model, and the tests ask it again.
const ALWAYS = /claude-(?:fable-5|[a-z]+-5[.-][1-9])(?!\d)/;

/** Whether the program has a model think also when it is told not to, whatever the model itself could do. */
export const alwaysThinks = (model: string): boolean => ALWAYS.test(model);
