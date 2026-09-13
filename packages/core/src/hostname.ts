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
/**
 * A DNS hostname: dot-separated labels of letters, digits and inner dashes.
 *
 * Deliberately strict about what a *sandbox address* may look like rather than accepting
 * everything DNS permits. Anything this rejects is something the user did not mean to type,
 * and the cost of accepting it is writing it into `dw.json`.
 */
const HOSTNAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+\.?$/;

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

  // Structure, not just "contains a dot". Without this the only test was `includes('.')`, so
  // any string with a dot in it came back unchanged — and the picker offers free text as a
  // switch target, so a password pasted into that box (`Summer2024.!`) normalised to itself,
  // was offered as a host, and one Enter later was written into dw.json as the hostname. The
  // R13 rules keep values out of *thrown* messages; nothing was guarding the value that gets
  // returned and then persisted to a file we tell people not to commit.
  if (!HOSTNAME.test(host)) {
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

/**
 * WebDAV log directory for an instance.
 *
 * Deterministic from the hostname, like Business Manager — every B2C instance serves its logs
 * from the same path, so nothing needs configuring.
 *
 * Prophet tails logs inside the editor and does it well; this is for the times you want the
 * directory listing itself, to see what files exist or to download one whole.
 */
export function logsUrl(hostname: string): string {
  return `https://${normalizeHostname(hostname)}/on/demandware.servlet/webdav/Sites/Logs/`;
}

/**
 * Whether a value is a full URL rather than a site id.
 *
 * One spelling of the question, used in both directions: the site-id field rejects anything
 * this accepts, and the alias field requires it. Two definitions would drift, and the drift
 * would land on the user as a value one screen accepts and the next refuses.
 */
export function isStorefrontUrl(site: string): boolean {
  return /^https?:\/\//i.test(site.trim());
}

/**
 * The standard storefront URL for one site on an instance.
 *
 * Unlike Business Manager and the logs, this cannot be derived from the hostname alone: an
 * instance hosts however many sites the project defines, and their ids are not discoverable
 * without an authenticated API call — which this tool does not make. So the site id is
 * declared, once for the project, and this builds the generic path from it.
 *
 * Where an instance answers somewhere else, that is an alias on the sandbox, and
 * `storefrontAddress` prefers it over this. A full URL is still accepted here so that lists
 * written before aliases existed keep opening, but nothing new is created in that shape.
 *
 * @throws {Error} if the value is neither a site id nor a URL. The message never quotes it
 *   (R13).
 */
export function storefrontUrl(hostname: string, site: string): string {
  const trimmed = site.trim();
  if (trimmed === '') {
    throw new Error('A storefront needs a site id or a URL.');
  }

  if (isStorefrontUrl(trimmed)) {
    return trimmed;
  }

  // A site id is a Business Manager identifier: letters, digits, dash and underscore.
  if (!/^[A-Za-z0-9_-]+$/.test(trimmed)) {
    throw new Error(
      'A storefront must be a site id like "RefArch", or a full URL beginning with https://.',
    );
  }

  return `https://${normalizeHostname(hostname)}/on/demandware.store/Sites-${trimmed}-Site/`;
}

/**
 * Normalise a storefront alias, accepting the form Business Manager shows.
 *
 * Business Manager lists aliases as bare hosts — `dev-shop.example.com` — under
 * Merchant Tools → SEO → Aliases. Requiring `https://` meant copying the value out of BM,
 * pasting it, and being refused, every time. A scheme is added when there is not one.
 *
 * A path is kept, because an alias can legitimately point at one (`shop.example.com/uk`).
 * Only the host is checked, and it is checked the same way a sandbox address is.
 *
 * @throws {Error} if what is left cannot be a host. The message never quotes it (R13).
 */
export function normalizeStorefrontAlias(value: string): string {
  const trimmed = value.trim();
  if (trimmed === '') {
    throw new Error('An alias is empty.');
  }

  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  // Everything before the first path, query or fragment delimiter, minus any port.
  const afterScheme = withScheme.replace(/^https?:\/\//i, '');
  const delimiter = afterScheme.search(/[/?#]/);
  const host = (delimiter === -1 ? afterScheme : afterScheme.slice(0, delimiter)).replace(
    /:\d+$/,
    '',
  );

  if (!HOSTNAME.test(host.toLowerCase())) {
    throw new Error('An alias must be an address like "shop.example.com".');
  }

  return withScheme;
}
