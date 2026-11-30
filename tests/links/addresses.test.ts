// M15-06 (D-83): web and email addresses found in page text for auto-link.
// Written before the detector (TDD): the tricky cases are trailing
// punctuation, brackets and quotes around an address, and line breaks.
import { describe, expect, it } from 'vitest';
import { findAddresses, type FoundAddress } from '../../src/model/links/addresses';

const uris = (text: string): string[] => findAddresses(text).map((a) => a.uri);
const spans = (text: string): string[] =>
  findAddresses(text).map((a: FoundAddress) => text.slice(a.start, a.end));

describe('web addresses', () => {
  it('finds http and https addresses as they are written', () => {
    expect(uris('See https://example.com/specs/rev-b for details')).toEqual([
      'https://example.com/specs/rev-b',
    ]);
    expect(uris('Old: http://example.net/standards?id=42')).toEqual([
      'http://example.net/standards?id=42',
    ]);
  });

  it('gives an address that starts with www. the https scheme', () => {
    expect(uris('www.example.org/drawings is the archive')).toEqual([
      'https://www.example.org/drawings',
    ]);
    expect(spans('www.example.org/drawings is the archive')).toEqual(['www.example.org/drawings']);
  });

  it('accepts the scheme in capitals', () => {
    expect(uris('HTTPS://EXAMPLE.COM/A')).toEqual(['HTTPS://EXAMPLE.COM/A']);
  });

  it('leaves trailing punctuation out', () => {
    for (const end of ['.', ',', ';', ':', '!', '?', '…'])
      expect(spans(`Go to https://example.com/a${end} Next`)).toEqual(['https://example.com/a']);
    expect(spans('At www.example.com.')).toEqual(['www.example.com']);
    expect(spans('Read https://example.com/a?b=1&c=2. Then')).toEqual([
      'https://example.com/a?b=1&c=2',
    ]);
  });

  it('keeps punctuation inside the address', () => {
    expect(spans('https://example.com/a.b,c;d:e/f?g=h&i=j#k')).toEqual([
      'https://example.com/a.b,c;d:e/f?g=h&i=j#k',
    ]);
    expect(spans('https://example.com:8080/x')).toEqual(['https://example.com:8080/x']);
  });

  it('leaves brackets around the address out, keeping balanced ones inside', () => {
    expect(spans('(see https://example.com/a)')).toEqual(['https://example.com/a']);
    expect(spans('[https://example.com/a]')).toEqual(['https://example.com/a']);
    expect(spans('<https://example.com/a>')).toEqual(['https://example.com/a']);
    expect(spans('{https://example.com/a}')).toEqual(['https://example.com/a']);
    expect(spans('https://en.example.org/wiki/Beam_(structure)')).toEqual([
      'https://en.example.org/wiki/Beam_(structure)',
    ]);
    expect(spans('(https://en.example.org/wiki/Beam_(structure))')).toEqual([
      'https://en.example.org/wiki/Beam_(structure)',
    ]);
    expect(spans('(https://example.com/a).')).toEqual(['https://example.com/a']);
  });

  it('leaves quotes around the address out', () => {
    expect(spans('"https://example.com/a"')).toEqual(['https://example.com/a']);
    expect(spans("'https://example.com/a'")).toEqual(['https://example.com/a']);
    expect(spans('“https://example.com/a”')).toEqual(['https://example.com/a']);
    expect(spans('«www.example.com»')).toEqual(['www.example.com']);
  });

  it('stops at a line break', () => {
    expect(spans('https://example.com/specs\r\nrev-b next line')).toEqual([
      'https://example.com/specs',
    ]);
    expect(spans('www.example.com\nNext')).toEqual(['www.example.com']);
    expect(spans('end of line https://example.com/a.\r\nhttps://example.com/b')).toEqual([
      'https://example.com/a',
      'https://example.com/b',
    ]);
  });

  it('needs a real host', () => {
    expect(uris('http:// nothing')).toEqual([]);
    expect(uris('https://localhost/x')).toEqual([]);
    expect(uris('https://example/x')).toEqual([]);
    expect(uris('www. and www.x')).toEqual([]);
    expect(uris('https://.com')).toEqual([]);
  });

  it('never links other schemes or bare file names', () => {
    expect(uris('javascript:alert(1) file:///c:/x.pdf ftp://example.com/a')).toEqual([]);
    expect(uris('Open report.pdf or drawing.dwg, or example.com')).toEqual([]);
    expect(uris('xwww.example.com')).toEqual([]);
  });

  it('finds several addresses in one text, in order', () => {
    const text =
      'Plain addresses (not links yet): https://example.com/specs/rev-b and www.example.org/drawings.';
    expect(uris(text)).toEqual([
      'https://example.com/specs/rev-b',
      'https://www.example.org/drawings',
    ]);
  });

  it('finds addresses with letters beyond ASCII', () => {
    expect(uris('https://bücher.example/straße')).toEqual(['https://bücher.example/straße']);
  });
});

describe('email addresses', () => {
  it('finds an email address and makes it a mailto: link', () => {
    expect(findAddresses('Questions to checker@example.com; thanks')).toEqual([
      {
        start: 13,
        end: 32,
        uri: 'mailto:checker@example.com',
        kind: 'email',
        text: 'checker@example.com',
      },
    ]);
  });

  it('leaves trailing punctuation and brackets out', () => {
    expect(spans('Mail first.last@example.co.uk.')).toEqual(['first.last@example.co.uk']);
    expect(spans('(a.b-c+tag@sub.example.com)')).toEqual(['a.b-c+tag@sub.example.com']);
    expect(spans('<j_doe@example.org>,')).toEqual(['j_doe@example.org']);
  });

  it('takes an address written with mailto:', () => {
    expect(findAddresses('mailto:reviews@example.com now')[0]).toMatchObject({
      uri: 'mailto:reviews@example.com',
      text: 'mailto:reviews@example.com',
    });
  });

  it('needs a domain with a dot and a name before the @', () => {
    expect(uris('@example.com')).toEqual([]);
    expect(uris('user@localhost')).toEqual([]);
    expect(uris('user@example.')).toEqual([]);
    expect(uris('a@b@c.com')).toEqual([]);
    expect(uris('user@.example.com')).toEqual([]);
  });

  it('does not find an email address inside a web address', () => {
    expect(uris('https://user@example.com/path')).toEqual(['https://user@example.com/path']);
  });
});

describe('limits', () => {
  it('ignores runs too long to be an address', () => {
    expect(uris(`https://example.com/${'a'.repeat(3000)}`)).toEqual([]);
  });

  it('handles empty text', () => {
    expect(findAddresses('')).toEqual([]);
  });
});
