// Developer and Artist are pages of their own, outside the app: aduna.dpdns.org/dev and aduna.dpdns.org/art (ToolPages.jsx).
// Settings, the command palette and the theme preview bar link to them from here, so the addresses are written once.
// The server keeps the same two names out of the affiliate link names (RESERVED in server/affiliate.js).
export const TOOL_PAGES = { developer: '/dev', artist: '/art' };
export const toolPageFor = (tab) => (Object.prototype.hasOwnProperty.call(TOOL_PAGES, tab) ? TOOL_PAGES[tab] : null);
