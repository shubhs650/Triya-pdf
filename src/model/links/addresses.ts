// Web and email addresses in page text, for auto-link (M15-06, D-83, ADR-036
// decision 4). Pure: the Work worker runs it over the text the search already
// extracts, and turns each match's character range into link rectangles.
//
// Only what the app may open becomes a link: http and https addresses, ones
// that start with "www." (given https), and email addresses (mailto:). Bare
// names such as "example.com" or "report.pdf" are left alone: too many file
// names look like them. An address never runs across whitespace (a line
// break included); punctuation, quotes and an unbalanced closing bracket at
// its end belong to the sentence, not the address.

export type AddressKind = 'web' | 'email';

export interface FoundAddress {
  /** UTF-16 index of the first character in the text. */
  start: number;
  /** UTF-16 index after the last character. */
  end: number;
  /** The link's address: https://…, http://… or mailto:…. */
  uri: string;
  kind: AddressKind;
  /** The address as written. */
  text: string;
}

/** Longer runs are not addresses (a hostile or broken text layer). */
const MAX_LENGTH = 2048;

/** Where a web address starts: a scheme or www., not inside a word or another address. */
const WEB_START = /(?<![\p{L}\p{N}_.@/\\-])(?:https?:\/\/|www\.)/giu;
/** What a web address is made of: anything but space, quotes and enclosing brackets. */
const WEB_CHAR = /[^\s"“”„«»<>{}[\]`^|\\]/u;
/** Never the last character of an address: the sentence's punctuation. */
const TRAILING = new Set(['.', ',', ';', ':', '!', '?', '…', "'", '’', '‘', '*', '-']);

const EMAIL =
  /(?<![\p{L}\p{N}._%+@/-])(mailto:)?([\p{L}\p{N}_%+-]+(?:\.[\p{L}\p{N}_%+-]+)*)@([\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+)/giu;

/** A host name with at least one dot and a top-level part of two letters or more. */
function goodHost(host: string): boolean {
  const labels = host.split('.');
  if (labels.length < 2) return false;
  if (labels.some((l) => !/^[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?$/u.test(l))) return false;
  return /^\p{L}{2,}$/u.test(labels[labels.length - 1] ?? '');
}

const count = (s: string, c: string): number => s.split(c).length - 1;

/** The address without the sentence's punctuation and an unbalanced ")" at its end. */
function trimEnd(s: string): string {
  let out = s;
  for (;;) {
    const last = out.at(-1);
    if (last === undefined) return out;
    if (TRAILING.has(last) || (last === ')' && count(out, '(') < count(out, ')'))) {
      out = out.slice(0, -1);
      continue;
    }
    return out;
  }
}

/** The host of a web address (after the scheme or from www.), or null. */
function hostOf(address: string): string | null {
  const rest = address.replace(/^https?:\/\//iu, '');
  const authority = rest.split(/[/?#]/u)[0] ?? '';
  const host = (
    authority.includes('@') ? authority.slice(authority.lastIndexOf('@') + 1) : authority
  ).replace(/:\d+$/u, '');
  return host || null;
}

function webAddresses(text: string): FoundAddress[] {
  const out: FoundAddress[] = [];
  WEB_START.lastIndex = 0;
  for (let m = WEB_START.exec(text); m; m = WEB_START.exec(text)) {
    const start = m.index;
    let end = start + m[0].length;
    while (end < text.length && end - start <= MAX_LENGTH && WEB_CHAR.test(text[end] ?? ' ')) end++;
    WEB_START.lastIndex = end;
    if (end - start > MAX_LENGTH) continue;
    const written = trimEnd(text.slice(start, end));
    const host = hostOf(written);
    if (!host || !goodHost(host)) continue;
    if (/^www\./iu.test(written) && host.split('.').length < 3) continue;
    const uri = /^www\./iu.test(written) ? `https://${written}` : written;
    out.push({ start, end: start + written.length, uri, kind: 'web', text: written });
  }
  return out;
}

function emailAddresses(text: string, taken: readonly FoundAddress[]): FoundAddress[] {
  const out: FoundAddress[] = [];
  EMAIL.lastIndex = 0;
  for (let m = EMAIL.exec(text); m; m = EMAIL.exec(text)) {
    const start = m.index;
    const [, , local = '', domainRaw = ''] = m;
    // A domain ends before a trailing dot or hyphen (the sentence's).
    const domain = domainRaw.replace(/[.-]+$/u, '');
    const end = start + m[0].length - (domainRaw.length - domain.length);
    // "a@b@c.com" is no address, and neither is a part of it.
    if (text[start + m[0].length] === '@') continue;
    if (!goodHost(domain)) continue;
    if (taken.some((w) => start < w.end && end > w.start)) continue;
    const written = text.slice(start, end);
    out.push({ start, end, uri: `mailto:${local}@${domain}`, kind: 'email', text: written });
  }
  return out;
}

/** Every web and email address in `text`, in reading order. */
export function findAddresses(text: string): FoundAddress[] {
  if (!text) return [];
  const web = webAddresses(text);
  return [...web, ...emailAddresses(text, web)].sort((a, b) => a.start - b.start);
}
