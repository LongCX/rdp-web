// The computers that the gateway has found.

export interface Machine {
  name: string;
  host: string;
  port: number;
  /** Other addresses of the same computer: in the local network and on Tailscale. */
  also?: string[];
}
/** ms: how long it takes to connect to it, null if it does not answer, missing while that is being found out. */
export interface Found extends Machine {
  ms?: number | null;
}
export const id = (m: Machine) => `${m.host}:${m.port}`;
/** Under all of these something may have been kept for it. */
export const ids = (m: Machine) => [m.host, ...(m.also ?? [])].map((host) => `${host}:${m.port}`);

/** The one to choose as long as nobody has. `last`: the id of the one used last, which may still turn up. */
export function pick(machines: Found[], last: string | undefined, searching: boolean): Found | undefined {
  const known = last ? machines.find((m) => ids(m).includes(last)) : undefined;
  if (known || (last && searching)) return known;
  return machines.find((m) => typeof m.ms === 'number') ?? (searching ? undefined : machines[0]);
}

/** The chosen one stays in the list, also if the gateway does not know it now. */
export function withChosen(machines: Found[], chosen: Found | undefined, searching: boolean): Found[] {
  if (!chosen || machines.some((m) => ids(m).includes(id(chosen)))) return machines;
  return [...machines, { ...chosen, ms: searching ? undefined : null }];
}

/** Those with the same name are told apart by their addresses. */
export function labels(machines: Found[]): string[] {
  const same = (m: Found) => machines.filter((other) => other.name === m.name).length > 1;
  return machines.map((m) => (same(m) ? `${m.name} (${m.host})` : m.name));
}
