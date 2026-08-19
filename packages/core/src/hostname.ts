/**
 * Hostname normalisation and display shortening (R1, R4).
 *
 * On-demand sandboxes are addressed as `<realm>-<instance>.dx.commercecloud.salesforce.com`.
 * Developers routinely refer to them by the bare `abcd-001` id, and routinely paste a full
 * Business Manager URL. Both must resolve to the same canonical hostname.
 */

/** Domain suffix for on-demand sandboxes. */
const ON_DEMAND_SUFFIX = '.dx.commercecloud.salesforce.com';

/** A bare on-demand id, e.g. `abcd-001`. */
const BARE_ID = /^[a-z0-9]+-[0-9]+$/;

/** A full on-demand hostname, capturing the `realm-instance` id. */
const ON_DEMAND_HOST = /^([a-z0-9]+-[0-9]+)\.dx\.commercecloud\.salesforce\.com$/;

/**
 * Convert user input into a canonical hostname.
 *
 * Accepts a bare on-demand id (`abcd-001`), a bare hostname, or a pasted URL with any
 * combination of scheme, port, path, query and fragment. Returns a lowercase host with
 * all of those stripped.
 *
 * Errors deliberately **never quote the input**. The quick pick takes free text (R4), so a
 * mis-paste can put a password here; echoing it would render the secret into a VS Code
 * notification and from there into the editor's logs. The user knows what they typed.
 *
 * @throws {Error} if the input is empty or cannot be read as a host.
 */
export function normalizeHostname(input: string): string {
  const trimmed = input.trim();
  if (trimmed === '') {
    throw new Error('Hostname is empty.');
  }

  // Strip scheme, then everything from the first path/query/fragment delimiter.
  let host = trimmed.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  const delimiter = host.search(/[/?#]/);
  if (delimiter !== -1) {
    host = host.slice(0, delimiter);
  }

  // Strip userinfo (`user:pass@host`) and any port.
  const at = host.lastIndexOf('@');
  if (at !== -1) {
    host = host.slice(at + 1);
  }
  host = host.replace(/:\d+$/, '');
  host = host.toLowerCase();

  if (host === '') {
    throw new Error('Cannot read a hostname from that value.');
  }

  if (BARE_ID.test(host)) {
    return `${host}${ON_DEMAND_SUFFIX}`;
  }

  if (!host.includes('.')) {
    throw new Error('Expected a sandbox id like "abcd-001" or a hostname like "host.example.com".');
  }

  return host;
}

/**
 * Shorten a hostname for the status bar (R1).
 *
 * On-demand sandboxes collapse to their `realm-instance` id; anything else keeps its
 * first label, which is the part that distinguishes one instance from another.
 */
export function shortenHostname(hostname: string): string {
  const host = hostname.trim().toLowerCase();
  const onDemand = ON_DEMAND_HOST.exec(host);
  if (onDemand) {
    return onDemand[1] as string;
  }

  const firstLabel = host.split('.')[0];
  return firstLabel !== undefined && firstLabel !== '' ? firstLabel : host;
}

/**
 * Business Manager URL for an instance (R11).
 *
 * Always https; the platform does not serve Business Manager over plain http.
 */
export function businessManagerUrl(hostname: string): string {
  return `https://${normalizeHostname(hostname)}/on/demandware.store/Sites-Site`;
}
