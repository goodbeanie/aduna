// Which ringtone an incoming call plays. Pure (no React, no audio): client/scripts/ringtones-test.mjs tests it in Node.
//
// The normal Aduna ringtone plays all year. The two special ones take over for the whole month of their event:
//   Halloween:  1 Oct - 31 Oct
//   Christmas:  1 Dec - 31 Dec
// "Day" means the calendar day on the person's own device, so it flips at their local midnight, not at UTC midnight.
// To add another one, put its file in client/public/sounds and add a line to SEASONAL.

export const DEFAULT_RINGTONE = { id: 'default', label: 'Aduna', url: '/sounds/ringtone.mp3' };
export const SEASONAL = [
  { id: 'halloween', label: 'Halloween', url: '/sounds/ringtone-halloween.mp3', month: 10 }, // month is 1-12
  { id: 'christmas', label: 'Christmas', url: '/sounds/ringtone-christmas.mp3', month: 12 },
];

// Developer test mode (Settings > Developer): act as if this event's window were open, whatever the date. null = the real calendar.
// App.jsx sets it from the signed-in account; the themes (seasonal.js), the decorations and the ringtone all follow seasonOf(), so they follow it too.
let forced = null;
export function forceSeason(id) { forced = SEASONAL.some((s) => s.id === id) ? id : null; }
export const forcedSeason = () => forced;

// The first and last calendar day (as Date objects at local midnight) of an event's window in `year`.
export function windowOf(special, year) {
  return {
    from: new Date(year, special.month - 1, 1),
    to: new Date(year, special.month, 0), // day 0 of the next month is the last day of this one
  };
}

// The special event whose window contains `now`: { special, end } (end = last day of the window, a Date at local midnight), or null.
// Ringtones and the limited-time themes (seasonal.js) both use this, so they always start and stop together. `end` is null in test mode.
export function seasonOf(now = new Date()) {
  if (forced) return { special: SEASONAL.find((s) => s.id === forced), end: null }; // test mode: no end date
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) return null;
  const special = SEASONAL.find((s) => s.month === now.getMonth() + 1);
  return special ? { special, end: windowOf(special, now.getFullYear()).to } : null;
}

// The ringtone to play on `now`: { id, label, url }.
export function ringtoneFor(now = new Date()) {
  const f = seasonOf(now);
  return f ? { id: f.special.id, label: f.special.label, url: f.special.url } : DEFAULT_RINGTONE;
}
