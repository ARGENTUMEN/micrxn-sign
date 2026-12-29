// SPDX-License-Identifier: AGPL-3.0-only
// MICRXN Sign fork: language of what a signer receives (e-mails, completion
// record). MICRXN_LANGUAGE=es selects Mexican Spanish; unset (or en) keeps the
// original English texts. MICRXN_TIMEZONE is the IANA zone used to print dates
// in the Spanish texts; without it the document owner's zone is used, else UTC.
import { config } from './config.js';

const SUPPORTED = ['en', 'es'];
const warned = new Set();
const warnOnce = message => {
  if (warned.has(message)) return;
  warned.add(message);
  console.warn(message);
};

export function language() {
  const value = config.language();
  if (!value) return 'en';
  const base = value.split(/[-_]/)[0];
  if (SUPPORTED.includes(base)) return base;
  warnOnce('micrxn: MICRXN_LANGUAGE is not supported (use es or en); English is used');
  return 'en';
}

export const isSpanish = () => language() === 'es';

const validZone = zone => {
  if (!zone) return '';
  try {
    new Intl.DateTimeFormat('es-MX', { timeZone: zone });
    return zone;
  } catch {
    warnOnce('micrxn: a configured time zone is not a valid IANA name and is ignored');
    return '';
  }
};

export const timeZoneFor = owner => validZone(config.timeZone()) || validZone(owner?.Timezone) || 'UTC';

const toDate = value => {
  const d = new Date(value?.iso || value);
  return Number.isNaN(d.getTime()) ? null : d;
};

// "5 de enero de 2027"
export function formatDay(value, zone) {
  const d = toDate(value);
  if (!d) return '';
  return new Intl.DateTimeFormat('es-MX', { timeZone: zone, day: 'numeric', month: 'long', year: 'numeric' }).format(d);
}

// "5 de enero de 2027, 14:03:22 (GMT-06:00)": the offset is always printed.
export function formatMoment(value, zone) {
  const d = toDate(value);
  if (!d) return '';
  const time = new Intl.DateTimeFormat('es-MX', { timeZone: zone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(d);
  const offset = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
    .formatToParts(d)
    .find(p => p.type === 'timeZoneName')?.value;
  return `${formatDay(d, zone)}, ${time} (${offset || 'GMT'})`;
}
