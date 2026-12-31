/** How deep causes are followed: one may lead back to itself. */
const MAX_CAUSES = 5;

function plainly(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const said = `${error.name}: ${error.message}`;
  // Chrome begins the stack with the message, and others leave it out.
  return error.stack === undefined
    ? said
    : error.stack.includes(error.message)
      ? error.stack
      : `${said}\n${error.stack}`;
}

/** What broke, as somebody would send it to who can repair it. `place` is where in the app that was. */
export function detailsOf(error: unknown, place?: string): string {
  const parts = place === undefined ? [] : [place];
  let next = error;
  for (let depth = 0; next !== undefined && depth <= MAX_CAUSES; depth += 1) {
    parts.push(depth === 0 ? plainly(next) : `Caused by ${plainly(next)}`);
    next = next instanceof Error ? next.cause : undefined;
  }
  return parts.join("\n\n");
}
