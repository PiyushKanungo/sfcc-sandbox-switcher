import {
  businessManagerUrl,
  logsUrl,
  normalizeHostname,
  shortenHostname,
  storefrontUrl,
} from '../src/hostname';

describe('normalizeHostname (R4)', () => {
  it('expands a bare on-demand id', () => {
    expect(normalizeHostname('abcd-001')).toBe('abcd-001.dx.commercecloud.salesforce.com');
  });

  it('leaves a clean hostname alone', () => {
    expect(normalizeHostname('abcd-001.dx.commercecloud.salesforce.com')).toBe(
      'abcd-001.dx.commercecloud.salesforce.com',
    );
  });

  it.each([
    ['https://abcd-001.dx.commercecloud.salesforce.com/on/demandware.store/Sites-Site'],
    ['http://abcd-001.dx.commercecloud.salesforce.com'],
    ['abcd-001.dx.commercecloud.salesforce.com:443'],
    ['https://abcd-001.dx.commercecloud.salesforce.com:443/on/demandware.store/Sites-Site?x=1#y'],
    ['  abcd-001.dx.commercecloud.salesforce.com/  '],
  ])('strips scheme, port and path from %s', (input) => {
    expect(normalizeHostname(input)).toBe('abcd-001.dx.commercecloud.salesforce.com');
  });

  it('lowercases input', () => {
    expect(normalizeHostname('ABCD-001.DX.CommerceCloud.Salesforce.COM')).toBe(
      'abcd-001.dx.commercecloud.salesforce.com',
    );
  });

  it('strips credentials pasted as part of a URL', () => {
    expect(normalizeHostname('https://user:pass@staging.example.com/path')).toBe(
      'staging.example.com',
    );
  });

  it('accepts a non-Salesforce hostname unchanged', () => {
    expect(normalizeHostname('staging.example.com')).toBe('staging.example.com');
  });

  it.each([[''], ['   '], ['not-a-host'], ['https://']])('rejects %s', (input) => {
    expect(() => normalizeHostname(input)).toThrow();
  });
});

describe('shortenHostname (R1)', () => {
  it('collapses an on-demand hostname to its realm-instance id', () => {
    expect(shortenHostname('abcd-001.dx.commercecloud.salesforce.com')).toBe('abcd-001');
  });

  it('keeps the distinguishing first label for other hosts', () => {
    expect(shortenHostname('staging.example.com')).toBe('staging');
  });

  it('is stable for input that is already short', () => {
    expect(shortenHostname('abcd-001')).toBe('abcd-001');
  });
});

describe('businessManagerUrl (R11)', () => {
  it('builds an https Business Manager URL from an id', () => {
    expect(businessManagerUrl('abcd-001')).toBe(
      'https://abcd-001.dx.commercecloud.salesforce.com/on/demandware.store/Sites-Site',
    );
  });
});

describe('logsUrl', () => {
  it('points at the WebDAV log directory', () => {
    expect(logsUrl('abcd-001')).toBe(
      'https://abcd-001.dx.commercecloud.salesforce.com/on/demandware.servlet/webdav/Sites/Logs/',
    );
  });

  it('normalises its input like everything else', () => {
    expect(logsUrl('https://abcd-001.dx.commercecloud.salesforce.com:443/on/x')).toBe(
      'https://abcd-001.dx.commercecloud.salesforce.com/on/demandware.servlet/webdav/Sites/Logs/',
    );
  });
});

describe('storefrontUrl', () => {
  it('builds the generic path from a site id', () => {
    expect(storefrontUrl('abcd-001', 'RefArch')).toBe(
      'https://abcd-001.dx.commercecloud.salesforce.com/on/demandware.store/Sites-RefArch-Site/',
    );
  });

  it('takes a full URL as given, for a site behind an alias', () => {
    // An alias lives on a different domain, so there is no path to assemble.
    expect(storefrontUrl('abcd-001', 'https://shop.example.com/uk')).toBe(
      'https://shop.example.com/uk',
    );
  });

  it('accepts the characters a site id can contain', () => {
    expect(storefrontUrl('abcd-001', 'RefArch_Global-2')).toContain('Sites-RefArch_Global-2-Site');
  });

  it('rejects something that is neither, without quoting it', () => {
    // R13: the value could be anything, including a secret pasted into the wrong field.
    const bad = 'SUPERSECRET-CANARY /?&';
    expect(() => storefrontUrl('abcd-001', bad)).toThrow();
    try {
      storefrontUrl('abcd-001', bad);
    } catch (error) {
      expect((error as Error).message).not.toContain('SUPERSECRET');
    }
  });

  it('rejects an empty site', () => {
    expect(() => storefrontUrl('abcd-001', '   ')).toThrow();
  });
});
