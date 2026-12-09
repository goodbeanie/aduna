import React, { useEffect, useRef, useState } from 'react';
import { Icon } from './ui.jsx';
import { SettingsSections } from './SettingsSections.jsx';
import { ProfileEditor } from './Modals.jsx';
import { AppearancePicker } from './Appearance.jsx';
import { NotificationSettings } from './Notifications.jsx';
import { VoiceSettings } from './VoiceSettings.jsx';
import { SecuritySettings } from './Security.jsx';
import { BadgeSettings } from './Badges.jsx';
import { WhatsNewSettings } from './WhatsNew.jsx';
import { LanguageSettings } from './Setup.jsx';
import { ActivitySettings } from './Activity.jsx';
import { RecapSettings, useRecap } from './Recap.jsx';
import { ExternalPages } from './ExternalPages.jsx';
import { StorageSettings } from './Storage.jsx';
import { useLang } from './i18n.js';
import { askConfirm } from './Dialogs.jsx';

const TABS = [['profile', 'tabProfile', 'smile'], ['activity', 'tabActivity', 'play'], ['appearance', 'tabAppearance', 'palette'], ['language', 'tabLanguage', 'globe'], ['notifications', 'tabNotifications', 'bell'], ['voice', 'tabVoice', 'mic'], ['security', 'tabSecurity', 'lock'], ['storage', 'Storage', 'bag'], ['whatsnew', 'tabWhatsNew', 'bulb'], ['pages', 'External pages', 'link']];

// Only offered once the server has built a recap (GET /api/recap has a year). The label is plain English on purpose, so i18n.js stays as it is.
const RECAP_TAB = ['recap', 'Year in review', 'calendar'];

// Extra words the settings search also matches, so "password" finds Security and "theme" finds Appearance.
const KEYWORDS = {
  profile: 'avatar picture name bio banner frame status',
  activity: 'game playing status presence hide show',
  appearance: 'theme colour color dark light font accent',
  language: 'translate locale',
  notifications: 'sound alerts mute desktop',
  voice: 'microphone mic camera audio input output zoom screen share shortcut hotkey keybind',
  security: 'password two factor 2fa sessions login email',
  storage: 'space files messages usage plus limit photos pictures banner delete',
  whatsnew: 'updates changelog release',
  pages: 'developer bots api themes artist shop affiliate payments posts admin dev art',
  recap: 'wrapped stats summary annual yearly review',
  badges: 'creator shop',
};

// Full-screen settings: a section list on the left (a tab bar on phones) and the chosen section on the right.
export function SettingsScreen({ me, storage = null, initialTab = 'profile', onClose, onSaved, onPrefs, onLogout, getSocketId }) {
  const { t } = useLang();
  const [tab, setTab] = useState(initialTab);
  const [q, setQ] = useState('');
  const mainRef = useRef(null); // the scrolling pane, and the page inside it: SettingsSections reads the section headings out of the page
  const contentRef = useRef(null);
  const recap = useRecap();
  const all = [...TABS.slice(0, 2), ...(recap && recap.year ? [RECAP_TAB] : []), ...TABS.slice(2), ...(me.creator ? [['badges', 'tabBadges', 'star']] : [])];
  const needle = q.trim().toLowerCase();
  const shown = needle ? all.filter(([id, label]) => (t(label) + ' ' + id + ' ' + (KEYWORDS[id] || '')).toLowerCase().includes(needle)) : all;
  useEffect(() => {
    // Esc closes settings, unless something on top of it (a dialog, a confirm) wants the key first
    const h = (e) => { if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.overlay, .dlg-layer')) onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  const confirmLogout = async () => {
    if (await askConfirm({ title: 'Log out?', body: 'You will be signed out of Aduna on this device.', confirmLabel: t('logOut') })) onLogout();
  };

  return (
    <div className="settings-screen" role="dialog" aria-label="Settings">
      <nav className="settings-nav">
        <button className="icon-btn settings-navclose" onClick={onClose} aria-label={t('closeSettings')}><Icon name="close" size={20} /></button>
        <h2>{t('settings')}</h2>
        <input
          type="search"
          className="settings-search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && shown.length) { setTab(shown[0][0]); }
            if (e.key === 'Escape' && q) { e.stopPropagation(); setQ(''); }
          }}
          placeholder={t('search') === 'search' ? 'Search settings' : t('search')}
          aria-label="Search settings"
        />
        {shown.map(([id, label, icon]) => (
          <button key={id} className={'settings-tab' + (tab === id ? ' on' : '')} onClick={() => setTab(id)}>
            <Icon name={icon} size={18} /><span>{t(label)}</span>
          </button>
        ))}
        {!shown.length && <p className="muted small settings-nomatch">No settings match “{q}”.</p>}
        <div className="spacer" />
        <button className="settings-tab danger-text" onClick={confirmLogout}><span>{t('logOut')}</span></button>
      </nav>
      <SettingsSections tab={tab} contentRef={contentRef} mainRef={mainRef} />
      <main className="settings-main" ref={mainRef}>
        <button className="icon-btn settings-close" onClick={onClose} aria-label={t('closeSettings')} title={t('closeEsc')}><Icon name="close" size={20} /></button>
        <div className="settings-content" ref={contentRef}>
          {/* The profile editor stays mounted (just hidden) while another tab is open, so edits you have not saved yet are not lost by looking at Appearance or Security. */}
          <div style={tab === 'profile' ? undefined : { display: 'none' }}><h1>{t('tabProfile')}</h1><ProfileEditor me={me} onClose={onClose} onSaved={onSaved} onLogout={onLogout} /></div>
          {tab === 'notifications' && <><h1>{t('tabNotifications')}</h1><NotificationSettings me={me} onPrefs={onPrefs} /></>}
          {tab === 'activity' && <><h1>{t('tabActivity')}</h1><ActivitySettings me={me} onSaved={onSaved} /></>}
          {tab === 'recap' && recap && recap.year && <><h1>{t('Year in review')}</h1><RecapSettings me={me} recap={recap} /></>}
          {tab === 'voice' && <><h1>{t('tabVoice')}</h1><VoiceSettings me={me} /></>}
          {tab === 'security' && <><h1>{t('tabSecurity')}</h1><SecuritySettings me={me} onSaved={onSaved} getSocketId={getSocketId} onLogout={onLogout} /></>}
          {tab === 'whatsnew' && <><h1>{t('tabWhatsNew')}</h1><WhatsNewSettings /></>}
          {tab === 'storage' && <><h1>{t('Storage')}</h1><StorageSettings storage={storage} /></>}
          {tab === 'pages' && <><h1>{t('External pages')}</h1><ExternalPages me={me} /></>}
          {tab === 'badges' && me.creator && <><h1>{t('tabBadges')}</h1><BadgeSettings /></>}
          {tab === 'appearance' && <><h1>{t('tabAppearance')}</h1><AppearancePicker /></>}
          {tab === 'language' && <><h1>{t('tabLanguage')}</h1><LanguageSettings me={me} onSaved={onSaved} /></>}
        </div>
      </main>
    </div>
  );
}
