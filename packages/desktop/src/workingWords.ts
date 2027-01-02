/** Says that agents are at work, and what becomes of them. */
export const workingWords = (agents: number, then: string): string =>
  agents === 1 ? `1 agent is working. It will ${then}.` : `${agents} agents are working. They will ${then}.`;
