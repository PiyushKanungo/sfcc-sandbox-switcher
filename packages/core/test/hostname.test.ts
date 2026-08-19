import { businessManagerUrl, normalizeHostname, shortenHostname } from '../src/hostname';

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
