import React from 'react';
import { Icon } from './ui.jsx';
import { usePhone } from './panels.js';

// The "Shortcuts" section (Settings > Appearance > Layout). On a phone it is the bottom bar (Servers, DMs, Posts, Search, You); elsewhere it is off until
// someone places it in a slot. The same actions already exist elsewhere in the app, this just keeps them one tap away.
// It lays itself out as a column on the left or right and as a row on the top or bottom (panels.css).
// Every button is drawn and the ones turned off are hidden with CSS (ITEMS.quick in panels.js says which are on to begin with, and on a phone).
// The buttons are drawn in the order of QUICK_ORDER (panels.js); `active` says which one is the screen you are on, `badges` carries the counts.
const SHORT = { dms: 'DMs', search: 'Search' }; // the text on a phone, where five buttons share the width
export default function QuickPanel({ slot, active = {}, badges = {}, onServers, onDms, onPosts, onYou, onFriends, onExplore, onShop, onSettings, onQuests, onEmoji, onProfile, onAddServer }) {
  const phone = usePhone();
  const items = [
    ['servers', 'users', 'Servers', onServers],
    ['dms', 'message', 'Direct messages', onDms],
    ...(onPosts ? [['posts', 'camera', 'Posts', onPosts]] : []), // only for the accounts that have Posts
    ['search', 'search', 'Jump to…', () => window.dispatchEvent(new Event('aduna:palette'))],
    ['you', 'user', 'You', onYou],
    ['friends', 'users', 'Friends', onFriends],
    ['explorer', 'globe', 'Explorer', onExplore],
    ['shop', 'bag', 'Shop', onShop],
    ['quests', 'flag', 'Quests', onQuests],
    ['emoji', 'smile', 'Custom emoji', onEmoji],
    ['profile', 'user', 'Your profile', onProfile],
    ['addserver', 'plus', 'Create or join a server', onAddServer],
    ['settings', 'gear', 'Settings', onSettings],
  ];
  return (
    // data-ui="tabbar" is the hook themes already use for the phone's bottom bar (devtheme.js), so it keeps that name while the bar is at the bottom
    <nav className="quick" data-ui={slot === 'bottom' ? 'tabbar' : 'shortcuts'} data-panel="quick" data-slot={slot} aria-label={slot === 'bottom' ? 'Main' : 'Shortcuts'}>
      {items.map(([id, icon, label, run]) => (
        <button type="button" key={id} data-item={id} className={'quick-btn' + (active[id] ? ' on' : '')} title={label} aria-label={label} aria-current={active[id] ? 'page' : undefined} onClick={run}>
          <Icon name={icon} size={phone && slot === 'bottom' ? 22 : 18} /><span>{phone && SHORT[id] ? SHORT[id] : label}</span>
          {badges[id] ? <i className="quick-badge" aria-hidden="true">{badges[id]}</i> : null}
        </button>
      ))}
    </nav>
  );
}
