// Small formatting helpers for posts and profiles (no React, no imports), shared by PostCard.jsx, ProfileStats.jsx and Posts.jsx.

export function ago(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + ' min ago';
  if (s < 86400) return Math.floor(s / 3600) + ' h ago';
  if (s < 7 * 86400) return Math.floor(s / 86400) + ' d ago';
  return new Date(ms).toLocaleDateString();
}

export const nameOf = (u) => (u ? u.displayName || u.username : 'Deleted user');

// 1,234 -> 1,234; 12,345 -> 12.3K; 1,500,000 -> 1.5M. Under 10,000 the whole number is shown.
export function compact(n) {
  n = Number(n) || 0;
  if (n < 10000) return String(n);
  if (n < 1e6) return (n / 1e3).toFixed(n < 1e5 ? 1 : 0).replace(/\.0$/, '') + 'K';
  return (n / 1e6).toFixed(n < 1e7 ? 1 : 0).replace(/\.0$/, '') + 'M';
}

// The address of one post (what Share copies).
export const postLink = (id) => location.origin + '/posts/' + id;
