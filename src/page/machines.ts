// The computers that the gateway has found.

export interface Machine {
  name: string;
  host: string;
  port: number;
  /** Other addresses of the same computer, each with the port: in the local network and on Tailscale. */
  also?: string[];
}
/** ms: how long it takes to connect to it, null if it does not answer, missing while that is being found out. */
export interface Found extends Machine {
  ms?: number | null;
}
export const id = (m: Machine) => `${m.host}:${m.port}`;
/** Under all of these something may have been kept for it. */
export const ids = (m: Machine) => [id(m), ...(m.also ?? [])];
/** As people write it: with the port only if it is not the usual one. */
export const address = (m: Machine) => (m.port === 3389 ? m.host : id(m));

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

/** A computer on the tailnet, as the gateway sees it. */
export interface Peer {
  name: string;
  host: string;
  online: boolean;
}
/** Where the gateway has looked. `tailnet`: null if it has no Tailscale. */
export interface Places {
  networks: string[];
  ports: number[];
  tailnet: Peer[] | null;
}

/** Why a computer on the tailnet is not in the list, or that it is. */
export function seen(tailnet: Peer[], machines: Found[]): { name: string; state: 'listed' | 'silent' | 'off' }[] {
  const hosts = new Set(machines.flatMap(ids).map((i) => i.slice(0, i.lastIndexOf(':'))));
  return tailnet.map(({ name, host, online }) => ({
    name,
    state: hosts.has(host) ? 'listed' : online ? 'silent' : 'off',
  }));
}

/** Those with the same name are told apart by their addresses. */
export function labels(machines: Found[]): string[] {
  const same = (m: Found) => machines.filter((other) => other.name === m.name).length > 1;
  const nameless = (m: Found) => m.name === m.host;
  return machines.map((m) => (!same(m) ? m.name : nameless(m) ? address(m) : `${m.name} (${address(m)})`));
}
