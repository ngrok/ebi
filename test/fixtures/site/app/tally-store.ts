/** Server state that an action changes, and the count of the layout loader's runs. */
type Tally = { count: number; layoutRuns: number };

const shared = globalThis as { ebiTally?: Tally };

export const tally: Tally = (shared.ebiTally ??= { count: 0, layoutRuns: 0 });
