export function relTime(seconds, nowMs = Date.now()) {
  if (!seconds) return 'n/a';
  const diff = seconds * 1000 - nowMs;
  const abs = Math.abs(diff);
  const units = [['day', 86400000], ['hour', 3600000], ['minute', 60000], ['second', 1000]];
  for (const [name, size] of units) {
    if (abs >= size || name === 'second') {
      const n = Math.floor(abs / size);
      const label = n + ' ' + name + (n === 1 ? '' : 's');
      return diff >= 0 ? 'in ' + label : label + ' ago';
    }
  }
  return 'n/a';
}

export function utc(seconds) {
  if (!seconds) return 'n/a';
  return new Date(seconds * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

export const shortAddr = (a) => (a && a.length === 42 ? a.slice(0, 6) + '…' + a.slice(-4) : a || 'n/a');
export const shortHash = (h) => (h && h.length === 66 ? h.slice(0, 10) + '…' + h.slice(-6) : h || 'n/a');
export const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);