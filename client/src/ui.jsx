import React from 'react';
import { imageUrl, FRAME } from './image.js';
import { t } from './i18n.js';
import { useUserTheme, themeCardStyle } from './profilethemes.js';

// STATUS_LABEL[status] gives the word in the current language (a screen redraws on a language change, so it is always read fresh)
export const STATUS_LABEL = new Proxy({}, { get: (_, k) => (typeof k === 'string' ? t('st_' + k) : undefined) });

// Marks a feature that is still being tested and may break.
export function BetaTag() {
  return <span className="beta-tag" title="Still being tested. Some things may not work yet.">BETA</span>;
}

// Shows the uploaded picture if there is one, otherwise the Aduna logo (avatarLogo) or the emoji / first letter on the avatar colour.
// `avatarPreview` is a temporary object URL used by the profile editor before saving.
// An animated picture (user.avatarAnim, a GIF) stays a still image until the pointer is over it, or `play` is set (a profile that is open).
export function Avatar({ user, size = 40, presence, play = false }) {
  const still = user?.avatarPreview || imageUrl(user?.avatarImage);
  const anim = user?.avatarPreview ? null : imageUrl(user?.avatarAnim);
  const frame = size >= 24 ? user?.framePreview || imageUrl(user?.frame) : null; // an artist's ring around the picture (see FRAME in image.js); too small to read under 24px
  const [failed, setFailed] = React.useState(null); // the src that failed to load, if any
  const [hover, setHover] = React.useState(false);
  const [frameSide, setFrameSide] = React.useState(FRAME.side); // the frame picture's own width: one made with room around the template square is wider than 512
  if (!user) return <div className="avatar" style={{ width: size, height: size, background: '#cfc5ac' }} />;
  const src = anim && failed !== anim && (play || hover) ? anim : still;
  const showImg = src && failed !== src;
  const label = user.avatarEmoji || (user.displayName || user.username || '?').slice(0, 1).toUpperCase();
  const ring = size * frameSide / FRAME.hole; // the frame picture is bigger than the avatar: the avatar fills its middle hole
  const hoverProps = anim && !play ? { onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false) } : null;
  return (
    <div className="avatar-wrap" style={{ width: size, height: size }} {...hoverProps}>
      <div className="avatar" style={{ width: size, height: size, background: user.avatarColor, fontSize: size * (user.avatarEmoji ? 0.52 : 0.46) }}>
        {showImg ? <img src={src} alt="" draggable={false} onError={() => setFailed(src)} /> : user.avatarLogo ? <span className="logo-mark" aria-hidden="true"><i className="logo-body" /></span> : label}
      </div>
      {frame && <img className="avatar-frame" src={frame} alt="" draggable={false} onLoad={(e) => setFrameSide(Math.max(FRAME.side, e.currentTarget.naturalWidth))} style={{ width: ring, height: ring, left: (size - ring) / 2, top: (size - ring) / 2 }} />}
      {presence && <span className={'dot ' + presence} style={{ width: Math.max(10, size * 0.3), height: Math.max(10, size * 0.3) }} />}
    </div>
  );
}

// A server's picture: its uploaded icon, or its initials. `preview` is a temporary object URL used by server settings before saving.
export function serverInitials(name) { return String(name || '?').split(/\s+/).filter(Boolean).map((w) => Array.from(w)[0]).join('').slice(0, 3).toUpperCase(); }
// An animated icon (server.iconAnim, a GIF) stays a still image until the pointer is over it, or `play` is set (an invite page, say).
export function ServerIcon({ server, size = 48, fill = false, preview, play = false }) {
  const still = preview !== undefined ? preview : imageUrl(server?.iconImage);
  const anim = preview !== undefined ? null : imageUrl(server?.iconAnim);
  const [failed, setFailed] = React.useState(null);
  const [hover, setHover] = React.useState(false);
  const src = anim && failed !== anim && (play || hover) ? anim : still;
  const showImg = src && failed !== src;
  const hoverProps = anim && !play ? { onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false) } : null;
  // no picture: a stable hue per server (from its id) so two initials tiles never look the same; the tint itself is mixed with the theme in refine.css
  const seed = String(server?.id || server?.name || '');
  let hue = 0; for (let i = 0; i < seed.length; i++) hue = (hue * 31 + seed.charCodeAt(i)) % 360;
  const style = { ...(fill ? null : { width: size, height: size, fontSize: Math.max(10, size * 0.34) }), ...(showImg ? null : { '--sh': hue }) };
  return (
    <span className={'server-icon' + (fill ? ' fill' : '') + (showImg ? '' : ' no-img')} style={style} {...hoverProps}>
      {showImg ? <img src={src} alt="" draggable={false} onError={() => setFailed(src)} /> : serverInitials(server?.name)}
    </span>
  );
}

// The Aduna Plus mark on a profile card, beside the profile picture. Two transparent layers: the star keeps its purple, and the black body is a mask
// painted with the card's text colour (var(--text)), so it reads dark on a light card and white on a dark one, including gradient profile themes.
export function PlusBadge({ size = 24 }) {
  return (
    <span className="plus-badge" style={{ '--pb': size + 'px' }} title="Aduna Plus" role="img" aria-label="Aduna Plus">
      <i className="plus-body" /><i className="plus-star" />
    </span>
  );
}

// The banner only appears on an open profile, so an animated one (user.bannerAnim) plays right away.
export function Banner({ user }) {
  const src = user.bannerPreview || imageUrl(user.bannerAnim || user.bannerImage);
  return <div className="banner" style={{ backgroundColor: user.bannerColor, backgroundImage: src ? `url("${src}")` : undefined }} />;
}

// A blurred, expanded copy of the banner under the top of a profile card. Put it first inside the card and add the `has-blur` class
// (bannerBlurClass) to the card. The banner stays sharp on top, the copy is stretched to fill a taller area, blurred, and fades out into the
// card's own colour / profile theme: banner -> blur fade -> theme. Only when the person ticked "Blur my banner" (user.bannerBlur).
// It uses the same picture as the banner (the GIF when there is one), or just the banner colour; nothing when the banner is empty.
const bannerBlurSrc = (user) => user.bannerPreview || imageUrl(user.bannerAnim || user.bannerImage);
export const bannerBlurClass = (user) => (user && user.bannerBlur && (bannerBlurSrc(user) || user.bannerColor) ? ' has-blur' : '');
export function BannerBlur({ user }) {
  const src = bannerBlurSrc(user);
  if (!user.bannerBlur || (!src && !user.bannerColor)) return null;
  return <div className="card-blur" aria-hidden="true" style={{ backgroundColor: user.bannerColor, backgroundImage: src ? `url("${src}")` : undefined }} />;
}

// A profile theme paints the card under the banner (the banner stays as the person set it).
// Returns { className, style } to put on the card: empty when the person wears no gradient theme.
export function useCardTheme(user) {
  const th = useUserTheme(user);
  return th ? { className: ' pt-card' + (th.animated ? ' pt-anim' : ''), style: themeCardStyle(th) } : { className: '', style: undefined };
}

const PATHS = {
  pin: <><path d="M12 21s-6-5.6-6-10a6 6 0 0112 0c0 4.4-6 10-6 10z" /><circle cx="12" cy="11" r="2.2" /></>,
  coin: <><path fill="currentColor" stroke="none" d="M2.3 12C7.18 6.92 13.17 2 18.56 2L21.73 2.58V2.71C17.02 4.57 12.31 7.78 8.93 12C12.31 16.25 17.02 19.46 21.73 21.32V21.45L18.56 22C13.17 22 7.18 17.11 2.3 12Z" /><path fill="currentColor" stroke="none" d="M12.85 12C15.52 9.06 18.52 6.71 21.73 4.68V19.33C18.52 17.32 15.52 14.97 12.85 12Z" /></>,
  camera: <><path d="M4 8.5h3.2L9 6h6l1.8 2.5H20v10H4z" /><circle cx="12" cy="13.2" r="3.2" /></>,
  link: <><path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 00-5.7 0l-3 3A4 4 0 0011 18.7l1-1" /></>,
  plus: <><path d="M12 5v14" /><path d="M5 12h14" /></>,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4 4" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  calendar: <><rect x="4" y="5.5" width="16" height="14.5" rx="2.6" /><path d="M4 10.2h16M8.6 3.5v4M15.4 3.5v4" /></>,
  bag: <><path d="M5.5 8h13l-1 11.5h-11z" /><path d="M9 10.5V7a3 3 0 016 0v3.5" /></>,
  star: <path d="M12 4l2.4 5 5.4.7-4 3.8 1 5.4L12 16.3 7.2 18.9l1-5.4-4-3.8 5.4-.7z" />,
  leaf: <><path d="M5 19c0-8 5-13 14-14 0 9-5 14-13 14z" /><path d="M5 19l8-8" /></>,
  cup: <><path d="M5 8h11v6a4 4 0 01-4 4H9a4 4 0 01-4-4z" /><path d="M16 9.5h1.5a2.5 2.5 0 010 5H16" /><path d="M8 4.5V6M12 4.5V6" /></>,
  globe: <><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17" /><path d="M12 3.5c2.5 2.6 3.5 5.4 3.5 8.5s-1 5.9-3.5 8.5c-2.5-2.6-3.5-5.4-3.5-8.5s1-5.9 3.5-8.5z" /></>,
  ball: <><circle cx="12" cy="12" r="8.5" /><path d="M12 3.5c-3.2 3.2-3.2 13.8 0 17M12 3.5c3.2 3.2 3.2 13.8 0 17M3.5 12h17" /></>,
  bulb: <><path d="M9 17.5h6M10 20.5h4" /><path d="M12 3.5a5.5 5.5 0 00-3.2 10c.5.4.7.9.7 1.5h5c0-.6.2-1.1.7-1.5A5.5 5.5 0 0012 3.5z" /></>,
  speaker: <><path d="M4.5 9.5h3L12 5.5v13l-4.5-4h-3z" /><path d="M15.5 9a4.2 4.2 0 010 6M18 6.8a7.5 7.5 0 010 10.4" /></>,
  speakeroff: <><path d="M4.5 9.5h3L12 5.5v13l-4.5-4h-3z" /><path d="M16 9.5l5 5M21 9.5l-5 5" /></>,
  music: <><path d="M9 17.5V6l10-2v11.5" /><circle cx="6.8" cy="17.5" r="2.2" /><circle cx="16.8" cy="15.5" r="2.2" /></>,
  rules: <><path d="M5.5 4.5h11a2 2 0 012 2v13h-11a2 2 0 01-2-2v-11a2 2 0 012-2z" /><path d="M8.5 9h7M8.5 12.5h7M8.5 16h4" /></>,
  todo: <><path d="M4.5 7l1.8 1.8L9.5 5.5M4.5 14.5l1.8 1.8 3.2-3.3" /><path d="M13 7.5h6.5M13 15h6.5" /></>,
  goal: <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4.5" /><circle cx="12" cy="12" r=".9" /></>,
  bell: <><path d="M6 16.5V11a6 6 0 1112 0v5.5l1.5 1.5h-15z" /><path d="M10 20.5a2 2 0 004 0" /></>,
  belloff: <><path d="M6 16.5V11a6 6 0 1112 0v5.5l1.5 1.5h-15z" /><path d="M10 20.5a2 2 0 004 0" /><path d="M4 4l16 16" /></>,
  pushpin: <><path d="M9.5 4h5M10 4v5.3L7.5 13h9L14 9.3V4" /><path d="M12 13v7" /></>,
  bookmark: <path d="M7 4.5h10a1 1 0 011 1V20l-6-4.2L6 20V5.5a1 1 0 011-1z" />,
  megaphone: <><path d="M4 10v4h3l8 4.5v-13L7 10z" /><path d="M18.5 9.5a3.5 3.5 0 010 5M7 14l1.2 5h2.3L9.5 15" /></>,
  hash: <path d="M9 4.5L7.5 19.5M16.5 4.5L15 19.5M4.5 9h15M4 15h15" />,
  close: <><path d="M6 6l12 12" /><path d="M18 6L6 18" /></>,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  chevron: <path d="M7 10l5 5 5-5" />,
  gear: <><circle cx="12" cy="12" r="3" /><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7" /></>,
  lock: <><rect x="5" y="10.5" width="14" height="9.5" rx="2.2" /><path d="M8 10.5V8a4 4 0 018 0v2.5" /></>,
  users: <><circle cx="9" cy="8.5" r="3.2" /><path d="M3 19c.5-3.2 3-5 6-5s5.5 1.8 6 5" /><path d="M16 5.6a3.2 3.2 0 010 5.8M18 14.4c1.8.6 2.8 2.2 3 4.6" /></>,
  message: <path d="M4 5.5h16v10.5H10l-4.5 3.5V16H4z" />,
  copy: <><rect x="8.5" y="8.5" width="11" height="11" rx="2" /><path d="M15.5 8.5V6.5a2 2 0 00-2-2h-7a2 2 0 00-2 2v7a2 2 0 002 2h2" /></>,
  user: <><circle cx="12" cy="8.5" r="3.6" /><path d="M5 20c.6-3.7 3.4-5.8 7-5.8s6.4 2.1 7 5.8" /></>,
  palette: <><path d="M12 3.5a8.5 8.5 0 000 17c1.4 0 2-.9 2-1.8 0-1.2-1-1.5-1-2.6 0-.9.7-1.6 1.6-1.6H17a3.5 3.5 0 003.5-3.5C20.5 6.7 16.7 3.5 12 3.5z" /><circle cx="7.8" cy="11.2" r=".9" /><circle cx="10.2" cy="7.6" r=".9" /><circle cx="14.6" cy="7.6" r=".9" /></>,
  smile: <><circle cx="12" cy="12" r="8.5" /><path d="M8.5 14c.9 1.3 2 2 3.5 2s2.6-.7 3.5-2" /><path d="M9.2 9.6v.2M14.8 9.6v.2" /></>,
  sticker: <><path d="M5.5 4.5h13a1 1 0 011 1V14l-5.5 5.5H5.5a1 1 0 01-1-1v-13a1 1 0 011-1z" /><path d="M19.5 14H15a1 1 0 00-1 1v4.5" /><path d="M8.5 10.5c.9 1.4 2 2 3.2 2" /><path d="M8.7 8.2v.2M13.3 8.2v.2" /></>,
  reply: <><path d="M9.5 6L4 11.5 9.5 17" /><path d="M4 11.5h9a7 7 0 017 7" /></>,
  edit: <><path d="M4 20h4L19 9a2.1 2.1 0 00-3-3L5 17z" /><path d="M14.5 7.5l3 3" /></>,
  trash: <><path d="M4.5 7h15" /><path d="M9.5 7V4.5h5V7" /><path d="M6.5 7l.8 12.5h9.4L17.5 7" /><path d="M10 11v5M14 11v5" /></>,
  alert: <><path d="M12 4.2l9 15.6H3z" /><path d="M12 10v4.2" /><path d="M12 17.2v.1" /></>,
  shield: <path d="M12 3.5l7 2.5v5.5c0 4.3-3 7.4-7 9-4-1.6-7-4.7-7-9V6z" />,
  crown: <path d="M4 17.5L3.5 8l5 4L12 6l3.5 6 5-4-.5 9.5z" />,
  flag: <><path d="M6 20.5V4" /><path d="M6 5h11l-2 3.5 2 3.5H6" /></>,
  clip: <path d="M20 11.5l-7.8 7.8a5 5 0 01-7-7l8-8a3.4 3.4 0 014.8 4.8l-8 8a1.8 1.8 0 01-2.5-2.5l7.3-7.3" />,
  file: <><path d="M6 3.5h8l4.5 4.5v12.5H6z" /><path d="M14 3.5V8h4.5" /></>,
  download: <><path d="M12 4v11" /><path d="M7.5 10.5L12 15l4.5-4.5" /><path d="M5 19.5h14" /></>,
  play: <path d="M8 5.5v13l10.5-6.5z" />,
  playc: <path d="M6.75 5.5v13l10.5-6.5z" />,
  pause: <><rect x="7" y="5.5" width="3.4" height="13" rx="1" /><rect x="13.6" y="5.5" width="3.4" height="13" rx="1" /></>,
  poll: <><path d="M5 20V11M12 20V4.5M19 20v-6.5" /><path d="M3.5 20.5h17" /></>,
  trend: <><path d="M4 17l5.5-5.5 3.5 3.5L20 7.5" /><path d="M15 7.5h5V12.5" /></>,
  wheel: <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="1.6" /><path d="M12 3.5v7M12 13.5v7M4.6 7.8l6 3.5M13.4 12.7l6 3.5M4.6 16.2l6-3.5M13.4 11.3l6-3.5" /></>,
  wordle: <><rect x="4" y="4" width="7" height="7" rx="1.5" /><rect x="13" y="4" width="7" height="7" rx="1.5" /><rect x="4" y="13" width="7" height="7" rx="1.5" /><rect x="13" y="13" width="7" height="7" rx="1.5" /></>,
  contexto: <><circle cx="12" cy="12" r="2" /><circle cx="12" cy="12" r="5.5" /><circle cx="12" cy="12" r="9" /></>,
  chess: <><circle cx="12" cy="6.5" r="2.7" /><path d="M10.2 9.6c.4 1.6.2 3.4-1.1 5.1M13.8 9.6c-.4 1.6-.2 3.4 1.1 5.1M8 17.5h8M6.5 21h11M9.1 14.7c-.6 1-1.1 1.9-1.1 2.8M14.9 14.7c.6 1 1.1 1.9 1.1 2.8" /></>,
  gamepad: <><rect x="3" y="7.5" width="18" height="10" rx="5" /><path d="M8 10.5v4M6 12.5h4" /><path d="M15.5 11.5v.1M17.5 13.5v.1" /></>,
  phone: <path d="M6.5 4h3l1.5 4-2 1.3a11 11 0 005.7 5.7L16 13l4 1.5v3a2 2 0 01-2.2 2A15.5 15.5 0 014.5 6.2 2 2 0 016.5 4z" />,
  video: <><rect x="3.5" y="6.5" width="12" height="11" rx="2.5" /><path d="M15.5 10.5l5-3v9l-5-3" /></>,
  videooff: <><rect x="3.5" y="6.5" width="12" height="11" rx="2.5" /><path d="M15.5 10.5l5-3v9l-5-3" /><path d="M4 4l16 16" /></>,
  mic: <><rect x="9" y="3.5" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0013 0M12 18v3" /></>,
  micoff: <><rect x="9" y="3.5" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0013 0M12 18v3" /><path d="M4 4l16 16" /></>,
  screen: <><rect x="3.5" y="5" width="17" height="11.5" rx="2" /><path d="M9 20h6M12 16.5V20" /></>,
  headphones: <><path d="M4.5 15v-3a7.5 7.5 0 0115 0v3" /><rect x="3.5" y="14" width="4" height="6.5" rx="1.8" /><rect x="16.5" y="14" width="4" height="6.5" rx="1.8" /></>,
  headphonesoff: <><path d="M4.5 15v-3a7.5 7.5 0 0115 0v3" /><rect x="3.5" y="14" width="4" height="6.5" rx="1.8" /><rect x="16.5" y="14" width="4" height="6.5" rx="1.8" /><path d="M4 4l16 16" /></>,
  signal: <path d="M5 19v-3M10 19v-6.5M15 19V9M20 19V5" />,
  back: <path d="M15 5l-7 7 7 7" />,
  folder: <path d="M3.5 7.5a2 2 0 012-2h4l2 2.5h7a2 2 0 012 2v7.5a2 2 0 01-2 2h-13a2 2 0 01-2-2z" />,
  exit: <><path d="M10 4.5H6.5a2 2 0 00-2 2v11a2 2 0 002 2H10" /><path d="M14 8l4 4-4 4M18 12H9.5" /></>,
  send: <path d="M20.5 3.5L10 14M20.5 3.5l-6.5 17-3.5-6.5L3.5 10.5z" />,
  expand: <path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" />,
  shrink: <path d="M20 10h-6V4M4 14h6v6M14 10l7-7M10 14l-7 7" />,
  code: <><path d="M9 7l-5 5 5 5" /><path d="M15 7l5 5-5 5" /><path d="M13.5 5l-3 14" /></>,
  bot: <><rect x="5" y="8.5" width="14" height="10" rx="3" /><path d="M12 8.5V5M10 4.5h4" /><circle cx="9.3" cy="13.3" r=".9" /><circle cx="14.7" cy="13.3" r=".9" /><path d="M9.5 16h5" /></>,
  more: <><circle cx="5.5" cy="12" r="1.2" /><circle cx="12" cy="12" r="1.2" /><circle cx="18.5" cy="12" r="1.2" /></>,
  flame: <path d="M12 3.5c.6 3-1.2 4.4-2.6 6.2C8.1 11.4 7 13 7 15a5 5 0 0010 0c0-1.7-.8-3-1.7-4-.3 1-1 1.6-1.8 1.7.4-3-.2-6.4-1.5-9.2z" />,
  hand: <><path d="M8 12V6.5a1.5 1.5 0 013 0V11M11 10.5V5a1.5 1.5 0 013 0v5.5M14 10.5V6.5a1.5 1.5 0 013 0V13" /><path d="M8 12l-1.7-1.8a1.4 1.4 0 00-2 2L8 17c1.3 2.5 3 3.5 5 3.5 3.3 0 5-2.4 5-6" /></>,
  heart: <path d="M12 19.5s-7-4.4-7-9.3A4 4 0 0112 8a4 4 0 017 2.2c0 4.9-7 9.3-7 9.3z" />,
};
export function Icon({ name, size = 18, className = '', ...rest }) {
  return (
    <svg className={'icon ' + className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
      {PATHS[name]}
    </svg>
  );
}

export const EMOJIS = ['👍', '❤️', '😂', '🎉', '😮', '😢', '🔥', '👀', '🙏', '✅', '❌', '💯'];

const modalStack = []; // open dialogs, newest last: only the newest one answers Escape and keeps Tab inside
const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled):not([type=hidden]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

// A dialog: announced as modal, takes focus when it opens (unless something inside already has it), keeps Tab inside,
// closes on Escape (only the topmost one), and gives focus back to what opened it.
// `bare` shows only the content with a close button in its corner: no frame, no title (the title is still read out to screen readers).
export function Modal({ title, onClose, children, wide, bare }) {
  const box = React.useRef(null);
  const token = React.useRef({});
  const close = React.useRef(onClose);
  close.current = onClose;
  React.useEffect(() => {
    const me = token.current, el = box.current, before = document.activeElement;
    modalStack.push(me);
    if (el && !el.contains(document.activeElement)) el.focus({ preventScroll: true });
    const onKey = (e) => {
      if (modalStack[modalStack.length - 1] !== me) return;
      if (e.key === 'Escape') { close.current(); return; }
      if (e.key !== 'Tab' || !el) return;
      const f = [...el.querySelectorAll(FOCUSABLE)].filter((n) => n.getClientRects().length);
      if (!f.length) { e.preventDefault(); return; }
      const first = f[0], last = f[f.length - 1], a = document.activeElement;
      if (e.shiftKey && (a === first || a === el)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && a === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      const i = modalStack.indexOf(me);
      if (i >= 0) modalStack.splice(i, 1);
      if (before && before.isConnected) before.focus?.({ preventScroll: true });
    };
  }, []);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div data-ui="modal" className={'modal' + (wide ? ' wide' : '') + (bare ? ' bare' : '')} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={box}>
        {bare
          ? <button className="icon-btn modal-x" onClick={onClose} aria-label="Close"><Icon name="close" size={16} /></button>
          : (
            <div className="modal-head">
              <h2>{title}</h2>
              <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" size={16} /></button>
            </div>
          )}
        {children}
      </div>
    </div>
  );
}

export const timeLabel = (ts) => {
  const d = new Date(ts);
  const today = new Date();
  const t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === today.toDateString()) return 'Today at ' + t;
  const y = new Date(today.getTime() - 86400000);
  if (d.toDateString() === y.toDateString()) return 'Yesterday at ' + t;
  const day = d.toLocaleDateString([], d.getFullYear() === today.getFullYear() ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
  return day + ', ' + t;
};

// Small badges next to a name: the Creator badge, the Artist badge, and any a creator gave the person. A badge is a picture or an emoji on a colour.
// The Artist badge (`glyph: 'artist'`) is a one-colour picture drawn as a mask in the surrounding text colour, so it follows light and dark themes.
export function BadgeIcons({ user, size = 16 }) {
  const list = Array.isArray(user?.badges) ? user.badges : [];
  if (!list.length) return null;
  return (
    <span className="ubadges">
      {list.map((b) => {
        if (b.glyph === 'supporter') return <span key={b.id} className={'ubadge sup sup-' + b.rank} role="img" aria-label={b.name} title={b.name} style={{ '--pb': size + 'px' }}><i className="sup-body" /><i className="sup-star" /></span>;
        if (b.glyph === 'artist') return <span key={b.id} className="ubadge glyph" role="img" aria-label={b.name} title={b.name} style={{ width: size, height: size, '--glyph': 'url(/badges/artist.png)' }} />;
        const src = typeof b.src === 'string' && b.src.startsWith('/badges/') ? b.src : b.builtin ? '/badges/creator.png' : imageUrl(b.image); // `src`: a badge with its own fixed picture in /badges (Founding Member)
        return (
          <span key={b.id} className="ubadge" title={b.name} style={{ width: size, height: size, fontSize: size * 0.7, background: src ? 'transparent' : b.color }}>
            {src ? <img src={src} alt={b.name} draggable={false} /> : b.emoji || Array.from(b.name)[0]}
          </span>
        );
      })}
    </span>
  );
}
