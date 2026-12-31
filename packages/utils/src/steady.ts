import * as Equal from "effect/Equal";

/** Goes on with the value there was, for as long as the next ones are equal. */
export function makeSteady<Value>() {
  let last: { readonly value: Value } | undefined;
  return (value: Value): Value => {
    if (last === undefined || !Equal.equals(last.value, value)) {
      last = { value };
    }
    return last.value;
  };
}
