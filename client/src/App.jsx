import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Auth from './Auth.jsx';
import VerifyEmail from './VerifyEmail.jsx';
import ResetPassword, { resetTokenFromLocation } from './ResetPassword.jsx';
import Chat from './Chat.jsx';
import Friends from './Friends.jsx';
import { Avatar, BadgeIcons, BetaTag, Icon, Modal, ServerIcon, STATUS_LABEL } from './ui.jsx';
import { nameProps } from './namestyle.js';
import { ContextMenuProvider, useContextMenu } from './ContextMenu.jsx';
import { imageUrl } from './image.js';
import { applyTheme, loadTheme, setServerTheme } from './themes.js';
import { forceSeason, forcedSeason } from './ringtones.js';
import { ServerSettings } from './ServerSettings.jsx';
import { ChannelSettings, CategorySettings } from './ChannelSettings.jsx';
import { ServerModal, ChannelModal, CategoryModal, InviteModal, NewDmModal, UserCard, ProfileEditor, SafetyModal, KickModal } from './Modals.jsx';
import { api, connectSocket, emitAck, markSignedIn, endSession, adoptLegacyToken } from './api.js';
import { appDeviceId } from './appdevice.js';
import { SettingsScreen } from './Settings.jsx';
import { SitePreviewBar } from './DevThemes.jsx';
import { toolPageFor } from './toolpages.js';
import { BotTag } from './Bots.jsx';
import { commandsFor } from './BotCommands.jsx';
import { ServerTagChip } from './ServerTag.jsx';
import { InviteContext, INVITE_CODE_RE, InviteCard, InvitePage } from './Invite.jsx';
import { adunaLink } from './applinks.js';
import * as np from './notifprefs.js';
import { ServerNotifications } from './ServerNotifications.jsx';
import { can, canManageAny, channelPerms, roleColorOf, rankOf, heldRoles, memberGroups, isOwner as ownerOrCo, isCoOwner } from './perms.js';
import { EmojiProvider, UEmoji, useEmoji } from './Emoji.jsx';
import { CallUI, CallStage, CallDock, inCall, useCall } from './Call.jsx';
import { useVoice, VoiceUI, VoicePanel, SHARE_FEATURE } from './Voice.jsx';
import { boostLevelNow } from './boost.js';
import { BoostModal } from './BoostModal.jsx';
import { BoostedTag, BoosterTag } from './BoostTags.jsx';
import { useBackStack } from './useBackStack.js';
import RulesView from './Rules.jsx';
import TodoView from './Todo.jsx';
import GoalsView from './Goals.jsx';
import LoungePage, { LOUNGE_ICON } from './LoungePage.jsx';
import EventsPage from './EventsPage.jsx';
import { upcomingCount, liveNow } from './gatherings.js';
import { mentionPreview, setChannelDirectory } from './Mentions.jsx';
import { plainText } from './stickers.js';
import Explorer from './Explorer.jsx';
import Credits from './Credits.jsx';
import Posts, { postIdFromPath } from './Posts.jsx';
import { StorageDock } from './Storage.jsx';
import { hasFeature } from './features.js';
import { ZOOM_FEATURE } from './sharezoom.js';
import { OnboardingFlow } from './Onboarding.jsx';
import Setup from './Setup.jsx';
import NameWarning from './NameWarning.jsx';
import ModWarning from './ModWarning.jsx';
import TermsGate from './TermsGate.jsx';
import { setLang, useLang } from './i18n.js';
import { layoutOf, moveChannel, moveCategory, saveLayout, sameLayout } from './layout.js';
import { slotOf, usePanels, useLayoutScreen, setLayoutAllowed } from './panels.js';
import QuickPanel from './QuickPanel.jsx';
import SectionOptions from './SectionOptions.jsx';
import UnreadPanel from './UnreadPanel.jsx';
import { loadKey, clearKeys, encryptFor, decryptFrom } from './crypto.js';
import { wrapDm, unwrapDm } from './envelope.js';
import { useGroups } from './useGroups.js';
import { GroupCallUI, GroupCallStage, GroupCallDock, GroupCallBanner, inGroupCall, useGroupCall } from './GroupCall.jsx';
import { NewGroupModal, GroupInfoModal, GroupIcon } from './Groups.jsx';
import * as notify from './notify.js';
import { NotifyPrompt } from './NotifyPrompt.jsx';
import { useGameDetection } from './Activity.jsx';
import { CommandPalette } from './CommandPalette.jsx';
import SavedLayer from './Saved.jsx';
import { FirstRun, markSaidHello } from './FirstRun.jsx';
import { UpdatePrompt, SiteUpdateNotice } from './UpdatePrompt.jsx';
import { ConnectionBar } from './ConnectionBar.jsx';
import { watchSocket } from './connection.js';
import { RailUpdateChip } from './RailUpdate.jsx';
import { WhatsNewPopup } from './WhatsNew.jsx';
import RecapPopup from './RecapPopup.jsx';
import { withCalls, mergeRecords } from './callhistory.js';
import { PAGE, SEARCH_PAGE, olderQuery, keepNewest } from './history.js';
import { clearDrafts, hasDraft, useDrafts } from './drafts.js';
import { clearSeen } from './seen.js';
import { DialogHost, toast as showToast, askConfirm } from './Dialogs.jsx';
import { PopMenu, EmptyState, ListSkeleton, Tooltips } from './ShellBits.jsx';
import ServerRail from './ServerRail.jsx';

// DM plaintext is a small JSON envelope so text and attachment details are encrypted together.
// Older messages are plain strings.
// Direct messages are end-to-end encrypted, so the server cannot read them. For the Halloween ("Trick or Treat") and Christmas (a GIF)
// quests the browser says what the message was; the server only counts it after its own checks (see server/events.js).
const TRICK_RE = /\btrick[\s-]*(?:or|n|and|&)[\s-]*treat(?:ing)?\b/i;
const questHint = (text, atts) => (TRICK_RE.test(String(text || '')) ? 'trick' : (atts || []).some((a) => a && a.gif) ? 'gif' : undefined);

const mergeById = (a, b) => {
  const map = new Map();
  [...a, ...b].forEach((m) => map.set(m.id, { ...(map.get(m.id) || {}), ...m }));
  return [...map.values()].sort((x, y) => x.createdAt - y.createdAt);
};

// The desktop app's card can expand to the whole message, up to this much
const CARD_TEXT = 2000;
// The phone's: the server keeps a DM push preview to the same length (see dm:send in server/index.js)
const DM_PREVIEW = 800;
// How someone's avatar looks when they have no picture, so the desktop card can draw it like the app does
const faceOf = (u) => (u ? { color: u.avatarColor || '', emoji: u.avatarEmoji || '', logo: !!u.avatarLogo } : undefined);

const CHANNEL_ICON = { voice: 'speaker', rules: 'rules', announcements: 'megaphone', todo: 'todo', goals: 'goal' };

const INVITE_PATH = /^\/invite\/([a-z0-9_-]{3,32})\/?$/i;

function BootSplash() {
  // The page's own splash (index.html) has been animating since load; pick the animation up at the same point so it does not restart.
  const d = { '--boot-d': `-${((typeof performance !== 'undefined' ? performance.now() : 0) / 1000 % 3.6).toFixed(2)}s` };
  return (
    <div className="boot resume" role="status" aria-label="Loading Aduna" style={d}>
      <div className="boot-wrap"><span className="boot-mark" /><span className="boot-word" /></div>
    </div>
  );
}

// The loading screen stays up for at least this long from the moment the page opened, even if the app is ready sooner.
// It plays in full once per browser session; after that (a reload, coming back to the tab) it only shows while the app is really loading.
// The desktop and Android apps load this same page, so they get it too.
const MIN_SPLASH_MS = 1800;
const splashSeen = () => { try { return sessionStorage.getItem('aduna-splash') === '1'; } catch { return false; } };

// "Voice Connected" panel for a voice channel: sits in the sidebar right above the storage bar (same look as the call panel).
// Click it to go back to the voice channel; the phone button leaves. Mute and deafen stay in the user panel below.
function VoiceDock({ voice, servers, onOpen }) {
  const id = voice.state.channelId;
  if (!id) return null;
  const sv = servers.find((x) => x.channels.some((c) => c.id === id));
  const ch = sv?.channels.find((c) => c.id === id);
  if (!ch) return null;
  const live = !voice.state.connecting;
  return (
    <div className="call-dock voice-dock-side" role="region" aria-label="Voice controls">
      <div className="cd-row">
        <span className={'signal' + (live ? ' live' : ' wait')}><Icon name="signal" size={18} /></span>
        <button className="cd-who" title="Go to the voice channel" onClick={() => onOpen(sv, ch)}>
          <b className={live ? '' : 'wait'}>{live ? 'Voice Connected' : 'Connecting…'}</b>
          <span>{ch.name} / {sv.name}</span>
        </button>
        <button className="cd-btn hang" title="Leave voice" aria-label="Leave voice" onClick={voice.actions.leave}><Icon name="phone" size={18} style={{ transform: 'rotate(135deg)' }} /></button>
      </div>
    </div>
  );
}

export default function App() {
  const { t: tr } = useLang(); // redraws the whole app when the language changes
  const [splashDone, setSplashDone] = useState(() => typeof performance === 'undefined' || performance.now() >= MIN_SPLASH_MS || splashSeen());
  useEffect(() => {
    if (splashDone) { try { sessionStorage.setItem('aduna-splash', '1'); } catch { /* storage blocked: it just plays again next time */ } return undefined; }
    const id = setTimeout(() => setSplashDone(true), Math.max(0, MIN_SPLASH_MS - performance.now()));
    return () => clearTimeout(id);
  }, [splashDone]);
  const [boot, setBoot] = useState('loading');
  const [me, setMe] = useState(null);
  const [privKey, setPrivKey] = useState(null);
  // opened from an invite link (/invite/<code>): show the join box page first
  const [invite, setInvite] = useState(() => (INVITE_PATH.exec(location.pathname)?.[1] || '').toLowerCase() || null);
  const [signingIn, setSigningIn] = useState(false); // a signed-out visitor pressed Join
  const [nameSkip, setNameSkip] = useState(false); // pressed Continue on the name warning screen (it comes back the next time the app opens)
  const [openId, setOpenId] = useState(null); // server to open once the app loads
  // opened from an emailed reset link (/reset#<token>): that page stands alone, it never looks up or changes the current session until the reset is done
  const [resetToken] = useState(() => resetTokenFromLocation());

  // the language saved on the account follows you to every device
  useEffect(() => { if (me?.lang) setLang(me.lang); }, [me?.lang]);

  // once per sign-in or app start: an account without device ids gets them now (the server ignores this when they are already there)
  useEffect(() => {
    if (!me?.id) return;
    appDeviceId().then((deviceId) => api('/me/device', { method: 'POST', body: { deviceId } })).catch(() => {});
  }, [me?.id]);

  // signed in: the app lives at "/", whichever address it was opened from (/login or /register after signing in, or the old /app). A query stays (a notification target).
  useEffect(() => {
    if (boot !== 'ready' || !/^\/(?:login|register|app)\/?$/.test(location.pathname)) return;
    try { history.replaceState(null, '', '/' + location.search); } catch { /* the address just stays */ }
  }, [boot]);

  useEffect(() => {
    if (resetToken !== null) return undefined;
    (async () => {
      await adoptLegacyToken(); // logged in before cookies existed: trade the old token for the cookie
      try {
        const { user } = await api('/me'); // the cookie says who we are (401 when nobody is signed in)
        const key = await loadKey(user.id);
        if (!key) { await endSession(); return setBoot('auth'); } // key lives on another device: sign in again to unlock it
        markSignedIn(true);
        setMe(user); setPrivKey(key); setBoot('ready');
      } catch (e) { if (e.status === 401) markSignedIn(false); setBoot('auth'); }
    })();
    return undefined;
  }, [resetToken]);

  // the server refused a request because the email is not verified (e.g. they just changed it)
  useEffect(() => {
    const h = () => setMe((m) => (m ? { ...m, emailVerified: false } : m));
    window.addEventListener('aduna:unverified', h);
    return () => window.removeEventListener('aduna:unverified', h);
  }, []);

  const leaveInvite = () => { history.replaceState(null, '', '/'); setInvite(null); setSigningIn(false); };

  if (resetToken !== null) return <ResetPassword token={resetToken} />;
  if (boot === 'loading' || !splashDone) return <BootSplash />;
  if (boot === 'auth' && invite && !signingIn) return <InvitePage code={invite} signedIn={false} onNeedAuth={() => setSigningIn(true)} />;
  if (boot === 'auth') {
    return <Auth onAuthed={async (u, k) => {
      setMe(u); setPrivKey(k);
      if (invite) { // they pressed Join: finish it as soon as they are signed in
        try { const { server } = await api('/servers/join', { method: 'POST', body: { code: invite } }); setOpenId(server.id); leaveInvite(); }
        catch { setSigningIn(false); } // e.g. a private server: the invite page shows why
      }
      setBoot('ready');
    }} />;
  }
  if (me?.needsSetup) { // first time in: language, and whether to join the Aduna server
    return <Setup onDone={(u) => setMe((m) => ({ ...m, ...u }))} onLogout={async () => { await endSession(); setMe(null); setPrivKey(null); setBoot('auth'); }} />;
  }
  if (me?.emailVerified === false) {
    return <VerifyEmail me={me} onUpdate={(u) => setMe((m) => ({ ...m, ...u }))} onLogout={async () => { await endSession(); setMe(null); setPrivKey(null); setBoot('auth'); }} />;
  }
  if (me?.terms?.needed) { // has not agreed to the current Terms of Service (server/terms.js): nothing else until they do
    return <TermsGate me={me} onUpdate={(u) => setMe((m) => ({ ...m, ...u }))} onLogout={async () => { await endSession(); setMe(null); setPrivKey(null); setBoot('auth'); }} />;
  }
  if (me?.modState?.pending?.length) { // a moderator warning that has not been read: nothing else until they press "I understand" (server/moderation.js)
    return <ModWarning me={me} onUpdate={(u) => setMe((m) => ({ ...m, ...u }))} onLogout={async () => { await endSession(); setMe(null); setPrivKey(null); setBoot('auth'); }} />;
  }
  if (me?.nameWarning && !nameSkip) {
    return <NameWarning me={me} onUpdate={(u) => setMe((m) => ({ ...m, ...u }))} onContinue={() => setNameSkip(true)} onLogout={async () => { await endSession(); setMe(null); setPrivKey(null); setBoot('auth'); }} />;
  }
  if (invite) return <InvitePage code={invite} signedIn onJoined={(sv) => { setOpenId(sv.id); leaveInvite(); }} onClose={leaveInvite} />;
  return <EmojiProvider><ContextMenuProvider><Main me={me} setMe={setMe} privKey={privKey} openServerId={openId} /></ContextMenuProvider></EmojiProvider>;
}

function Main({ me, setMe, privKey, openServerId }) {
  const { t: tr } = useLang(); // the main screen is its own component, so it needs its own copy
  const pan = usePanels(); // where each section sits (Settings > Appearance > Layout); used on wide screens and on phones
  const layoutScreen = useLayoutScreen();
  // the layout editor is open to every account
  const layoutOpen = true;
  useEffect(() => { setLayoutAllowed(layoutOpen); return () => setLayoutAllowed(false); }, [layoutOpen]);
  const placeOf = (id) => (layoutScreen || id !== 'profile' ? slotOf(pan, id) : 'dock'); // on a small tablet the profile bar always stays in the side list
  const firstOpen = useRef(openServerId); // an invite link just joined this server: start there
  // Developer test mode (Settings > Developer): look as if Halloween or Christmas were on, on every device signed in to this account.
  useEffect(() => {
    if ((forcedSeason() || null) === (me.seasonTest || null)) return;
    forceSeason(me.seasonTest || null);
    applyTheme(loadTheme());
  }, [me.seasonTest]);
  useEffect(() => () => { forceSeason(null); applyTheme(loadTheme()); }, []);
  const [servers, setServers] = useState([]);
  useEffect(() => { setChannelDirectory(servers); }, [servers]); // so previews of a #channel tag (replies, pins, notifications) show its name
  const [users, setUsers] = useState({ [me.id]: me });
  const [presence, setPresence] = useState({});
  const [view, setView] = useState(null);
  const [chan, setChan] = useState({});
  const [dmRaw, setDmRaw] = useState({});
  const [callsRaw, setCallsRaw] = useState({}); // partner userId -> finished calls with them (server/calllog.js), woven into that DM by time
  const [plain, setPlain] = useState({});
  const [convos, setConvos] = useState([]);
  const [fr, setFr] = useState({ friends: [], incoming: [], outgoing: [] });
  const [social, setSocial] = useState({ blocked: [], muted: [] }); // people you blocked / muted (full profiles; the ids are what the chat checks)
  const [unread, setUnread] = useState({});
  useDrafts(); // re-render when a draft is saved or cleared, so the DM list can show its "Draft" tag
  const [mentions, setMentions] = useState({}); // 'c:<channelId>' -> unread messages that mention you (kept in memory like unread)
  const [notePrefs, setNotePrefs] = useState({}); // serverId -> your notification settings for it (mute, level, ...); saved on your account
  const [typing, setTyping] = useState({});
  const [modal, setModal] = useState(null);
  const [menu, setMenu] = useState(false);
  const [collapsed, setCollapsed] = useState({}); // category id -> true while folded
  const [showList, setShowList] = useState(true); // phones: the channel / DM list is a screen of its own
  // Settings > Appearance points people at the Explorer's Themes tab: close settings and open the Explorer there.
  useEffect(() => {
    const open = (e) => { setModal(null); setView({ kind: 'dm', userId: null, explore: true, exploreTab: e.detail?.tab || 'themes' }); setShowList(false); };
    window.addEventListener('aduna:explore', open);
    return () => window.removeEventListener('aduna:explore', open);
  }, []);
  // "Preview on the whole site" in a developer theme closes settings so the app can be looked at
  useEffect(() => {
    const close = () => setModal((m) => (m?.type === 'edit' ? null : m));
    window.addEventListener('aduna:closesettings', close);
    return () => window.removeEventListener('aduna:closesettings', close);
  }, []);
  const [membersOpen, setMembersOpen] = useState(false); // narrow screens: the member list is a slide-over
  // Phones: Back closes a dialog, then the member list, then the chat (to the channel / DM list) instead of closing the app.
  useBackStack([
    { open: !showList, close: () => setShowList(true) },
    { open: membersOpen, close: () => setMembersOpen(false) },
    { open: !!modal, close: () => setModal(null) },
  ]);
  const [membersHidden, setMembersHidden] = useState(() => { try { return localStorage.getItem('aduna.members') === 'off'; } catch { return false; } }); // wide screens: hide the member list to give chat more room
  const [, tick] = useState(0);
  const [memberQ, setMemberQ] = useState(''); // the search box at the top of the member list
  const [friendsLoaded, setFriendsLoaded] = useState(false); // the friends list has come back at least once (Friends shows a skeleton until then)
  const { openManager } = useEmoji();
  const ctxMenu = useContextMenu();
  const [gifEnabled, setGifEnabled] = useState(false);
  const [balance, setBalance] = useState(null);   // your credits (private; arrives from /api/credits and the credits:update event)
  const [creditsRev, setCreditsRev] = useState(0); // goes up when the balance changes so the Credits page refreshes
  const [storage, setStorage] = useState(null);   // your storage plan and usage (private; from /api/storage and the storage:update event)
  const [gain, setGain] = useState(null);         // the little "+2" after a rewarded message
  const [justPaid, setJustPaid] = useState(false); // we just came back from Stripe Checkout
  const [loaded, setLoaded] = useState(false); // servers, presence and DMs have been fetched
  const payReturn = useRef(new URLSearchParams(location.search).get('credits')); // 'paid' | 'cancelled' | null
  const sponsorReturn = useRef((() => { const p = new URLSearchParams(location.search); return p.get('sponsored') ? { result: p.get('sponsored'), serverId: p.get('server') } : null; })()); // back from a sponsored server's Checkout
  const postLink = useRef(postIdFromPath(location.pathname)); // a shared post link (/posts/<id>) opened the app
  useEffect(() => { api('/credits').then((r) => setBalance(r.balance)).catch(() => {}); }, []);
  useEffect(() => { if (!gain) return undefined; const t = setTimeout(() => setGain(null), 2400); return () => clearTimeout(t); }, [gain]);
  useEffect(() => { api('/gifs/config').then((r) => setGifEnabled(r.enabled)).catch(() => {}); }, []);

  const socketRef = useRef(null);
  const [toast, setToast] = useState(null); // an announcement banner: { key, serverId, channelId, title, body }
  const [evToast, setEvToast] = useState(null); // an event reminder: { key, serverId, channelId, title, text, serverName }
  const [syncTick, setSyncTick] = useState(0); // goes up each time the live connection comes back after a drop: the open chat then fetches what it missed
  const serversRef = useRef([]);
  const viewRef = useRef(view);
  const meRef = useRef(me);
  const notePrefsRef = useRef(notePrefs);
  notePrefsRef.current = notePrefs;
  const prefsOf = () => meRef.current.notifPrefs || {}; // which notifications you want (Settings > Notifications); undefined = on
  const pendingNav = useRef(new URLSearchParams(location.search).get('n')); // a tapped notification opened the app on a chat
  const pendingFocus = useRef(new URLSearchParams(location.search).get('focus') === '1'); // ...from its Reply button: put the cursor in the message box
  const openTargetRef = useRef(() => {});
  const pendingGroup = useRef(null); // a tapped notification named a group before the group list had loaded
  const frIncoming = useRef(null);
  const usersRef = useRef(users);
  const plainRef = useRef(plain);
  const pending = useRef(new Set());
  const lastChan = useRef({});
  const call = useCall({ socketRef, privKey, getUser: (id) => usersRef.current[id], isPlus: () => !!meRef.current?.plus, canZoom: () => hasFeature(meRef.current, ZOOM_FEATURE) });
  const callHandleRef = useRef(call.handle);
  callHandleRef.current = call.handle;
  viewRef.current = view;
  meRef.current = me;
  serversRef.current = servers;
  usersRef.current = users;
  plainRef.current = plain;
  // A link to one of Aduna's own pages opens here, not in a new tab: the desktop and Android apps would otherwise send it out to the browser.
  useEffect(() => {
    const onClick = (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
      if (!a || a.hasAttribute('download')) return;
      const dest = adunaLink(a.href);
      if (!dest || (dest.kind !== 'invite' && !hasFeature(meRef.current, 'social-posts'))) return;
      e.preventDefault();
      if (dest.kind === 'invite') { setModal({ type: 'inviteLink', code: dest.code }); return; }
      // posts have their own page, so this stays in the same window but leaves the app
      location.assign(dest.kind === 'post' ? '/posts/' + encodeURIComponent(dest.id) : '/posts/u/' + encodeURIComponent(dest.id));
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, []);
  const blockedIds = useMemo(() => new Set(social.blocked.map((u) => u.id)), [social.blocked]);
  const mutedIds = useMemo(() => new Set(social.muted.map((u) => u.id)), [social.muted]);
  const blockedRef = useRef(blockedIds);
  const mutedRef = useRef(mutedIds);
  blockedRef.current = blockedIds;
  mutedRef.current = mutedIds;
  const addUsers = useCallback((list) => {
    setUsers((prev) => {
      const next = { ...prev };
      list.forEach((u) => { next[u.id] = { ...(next[u.id] || {}), ...u }; });
      return next;
    });
  }, []);
  // ---------- group chats (useGroups.js) and group calls (GroupCall.jsx) ----------
  // A group is shown inside the DM screens as view { kind: 'dm', userId: null, groupId }.
  const groups = useGroups({
    me, privKey, socketRef, users, addUsers,
    onIncoming: (m, g, read) => { // somebody else wrote in a group: count it, and notify when this tab is not in front
      const v = viewRef.current;
      const watching = v?.kind === 'dm' && v.groupId === m.group && !document.hidden;
      if (!watching) bump('g:' + m.group);
      if (notify.away() && prefsOf().dm !== false) {
        (async () => { // like DMs: this device decrypts the text for the notification, the server never sees it
          const t = await read();
          const who = usersRef.current[m.from];
          const text = t.invite ? 'Sent a server invite' : plainText(t.text) || (t.attachments?.length ? 'Sent an attachment' : 'Sent a message');
          notify.show({
            title: `${who?.displayName || 'Someone'} \u00b7 ${groupsRef.current.titleFor(m.group)}`,
            body: text.slice(0, 140),
            tag: 'm:' + m.id, target: 'g:' + m.group, kind: 'dm', sender: who?.displayName, icon: imageUrl(who?.avatarImage) || undefined, msgId: m.id, read: true,
            card: { title: groupsRef.current.titleFor(m.group), body: text.slice(0, CARD_TEXT), icon: imageUrl(who?.avatarImage) || undefined, face: faceOf(who) },
          });
        })().catch(() => {});
      }
    },
    onRemoved: (id, reason) => { // left, removed or deleted: get out of its screen
      clearUnread('g:' + id);
      setView((v) => (v?.kind === 'dm' && v.groupId === id ? { kind: 'dm', userId: null } : v));
      setModal((m) => (m && m.type === 'groupInfo' && m.id === id ? null : m));
      if (reason === 'deleted') showToast('A group chat was deleted by its owner.');
    },
  });
  const groupsRef = useRef(groups);
  groupsRef.current = groups;
  const gcall = useGroupCall({ socketRef, privKey, me, getUser: (id) => usersRef.current[id], isBusy: () => call.call.phase !== 'idle' });
  const gcallHandleRef = useRef(gcall.handle);
  gcallHandleRef.current = gcall.handle;

  const loadFriends = useCallback(async () => {
    const r = await api('/friends');
    setFr(r);
    const ids = new Set(r.incoming.map((x) => x.user.id));
    if (frIncoming.current) { // not the first load: anything new is a fresh request
      for (const x of r.incoming) {
        if (!frIncoming.current.has(x.user.id) && notify.away() && meRef.current.notifPrefs?.friends !== false) notify.show({ title: x.user.displayName, body: 'sent you a friend request', tag: 'friend:' + x.user.id, target: 'f', kind: 'friend', sender: x.user.displayName, icon: imageUrl(x.user.avatarImage) || undefined });
      }
    }
    frIncoming.current = ids;
    addUsers([...r.friends, ...r.incoming.map((x) => x.user), ...r.outgoing.map((x) => x.user)]);
  }, [addUsers]);
  const loadSocial = useCallback(async () => { // the people you blocked and muted (the server keeps both lists; other devices send 'social:changed')
    const r = await api('/blocks');
    setSocial({ blocked: r.blocked || [], muted: r.muted || [] });
    addUsers([...(r.blocked || []), ...(r.muted || [])]);
  }, [addUsers]);
  useEffect(() => { loadSocial().catch(() => {}); }, [loadSocial]);
  const bump = (key) => setUnread((p) => ({ ...p, [key]: (p[key] || 0) + 1 }));
  const clearUnread = (key) => {
    setUnread((p) => { if (!p[key]) return p; const n = { ...p }; delete n[key]; return n; });
    setMentions((p) => { if (!p[key]) return p; const n = { ...p }; delete n[key]; return n; });
  };
  const bumpMention = (key) => setMentions((p) => ({ ...p, [key]: (p[key] || 0) + 1 }));

  // ---------- server notification settings and saved unread / @ counts ----------
  // The server remembers where you stopped reading each channel, so a reload keeps the numbers. The rules for what
  // counts and what alerts are in notifprefs.js (the same file the server uses).
  const readTimers = useRef({});
  const markRead = (channelId) => { // told to the server a moment later; it uses its own clock, so no message you have seen is left unread
    const type = serversRef.current.flatMap((x) => x.channels).find((c) => c.id === channelId)?.type;
    if (type === 'voice' || type === 'rules' || type === 'todo' || type === 'goals') return; // nothing to read there (the server refuses it)
    clearTimeout(readTimers.current[channelId]);
    readTimers.current[channelId] = setTimeout(() => { api(`/channels/${channelId}/read`, { method: 'POST', body: {} }).catch(() => {}); }, 600);
  };
  const watchedKey = () => { const v = viewRef.current; return v?.kind === 'server' && !v.lounge && !v.events && !document.hidden ? 'c:' + v.channelId : null; }; // the Lounge or Events tab is open: no channel is being read
  // Replace the saved numbers: for every channel (keys === null) or only for the given channel keys.
  const applyCounts = (counts, keys) => {
    const watch = watchedKey();
    const inScope = (k) => k.startsWith('c:') && (!keys || keys.has(k));
    const pick = (field) => (p) => {
      const n = {};
      for (const [k, x] of Object.entries(p)) if (!inScope(k)) n[k] = x;
      for (const [k, x] of Object.entries(counts)) if (inScope(k) && k !== watch && x[field]) n[k] = x[field];
      return n;
    };
    setUnread(pick('unread'));
    setMentions(pick('mentions'));
  };
  const loadNotes = useCallback(async () => {
    const r = await api('/notif-state');
    setNotePrefs(r.prefs || {});
    applyCounts(r.counts || {}, null);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const saveNotes = async (serverId, next) => {
    const sv = serversRef.current.find((x) => x.id === serverId);
    const keep = new Set((sv?.channels || []).map((c) => c.id));
    const body = { ...next };
    if (body.channels) body.channels = Object.fromEntries(Object.entries(body.channels).filter(([id]) => keep.has(id)));
    const before = notePrefsRef.current[serverId];
    const put = (v) => setNotePrefs((p) => { const n = { ...p }; if (v && Object.keys(v).length) n[serverId] = v; else delete n[serverId]; return n; });
    put(body); // show the change at once
    try {
      const r = await api(`/servers/${serverId}/notifprefs`, { method: 'PUT', body });
      put(r.prefs);
      applyCounts(r.counts || {}, new Set((sv?.channels || []).map((c) => 'c:' + c.id)));
    } catch (e) { put(before); showToast(e.message || 'Could not save that. Try again.', 'error'); }
  };
  const markServerRead = async (sv) => {
    try { await api(`/servers/${sv.id}/read`, { method: 'POST', body: {} }); applyCounts({}, new Set(sv.channels.map((c) => 'c:' + c.id))); }
    catch (e) { showToast(e.message, 'error'); }
  };
  useEffect(() => { if (loaded) loadNotes().catch(() => {}); }, [loaded, loadNotes]);

  const logout = useCallback(async () => {
    socketRef.current?.disconnect();
    await Promise.race([notify.unsubscribe(true), new Promise((r) => setTimeout(r, 2500))]); // stop messages to this device before the token goes; it keeps status notices
    await clearKeys();
    clearDrafts(); clearSeen(); // unsent messages and read positions never outlive the session
    await endSession();
    location.reload();
  }, []);

  // ---------- initial load ----------
  useEffect(() => {
    (async () => {
      const [{ servers: sv }, { presence: pr }, { conversations }] = await Promise.all([api('/servers'), api('/presence'), api('/dms')]);
      setServers(sv);
      setPresence(pr);
      addUsers(sv.flatMap((s) => s.members));
      addUsers(conversations.map((c) => c.user));
      setConvos(conversations.map((c) => c.user.id));
      const first = sv.find((x) => x.id === firstOpen.current) || sv[0];
      if (first) setView({ kind: 'server', serverId: first.id, channelId: first.channels[0]?.id });
      else setView({ kind: 'dm', userId: null });
      if (payReturn.current) { // back from Stripe Checkout: show the Shop (where credits are bought)
        setView({ kind: 'dm', userId: null, shop: true }); setShowList(false);
        if (payReturn.current === 'paid') setJustPaid(true);
        history.replaceState(null, '', '/');
        payReturn.current = null;
      }
      if (sponsorReturn.current) { // back from a sponsored server's Checkout: open that server's Publish tab
        const { result, serverId } = sponsorReturn.current;
        const back = sv.find((x) => x.id === serverId);
        if (back) { setView({ kind: 'server', serverId: back.id, channelId: back.channels[0]?.id }); setModal({ type: 'serverSettings', tab: 'publish' }); }
        showToast(result === 'paid' ? 'Payment received. Your server will show as sponsored in a moment.' : 'Checkout cancelled. You were not charged.');
        history.replaceState(null, '', '/');
        sponsorReturn.current = null;
      }
      if (postLink.current) { // opened from a shared post link (/posts/<id>)
        if (hasFeature(meRef.current, 'social-posts')) location.assign('/posts/' + encodeURIComponent(postLink.current));
        else history.replaceState(null, '', '/');
        postLink.current = null;
      }
      setLoaded(true);
    })().catch((e) => { if (e.status === 401) logout(); });
  }, [addUsers, logout]);

  useEffect(() => { loadFriends().catch(() => {}).finally(() => setFriendsLoaded(true)); }, [loadFriends]);

  // ---------- decrypt DMs ----------
  const decryptMsg = useCallback(async (m) => {
    const partnerId = m.from === me.id ? m.to : m.from;
    let partner = usersRef.current[partnerId];
    if (!partner) { const { user } = await api('/users/' + partnerId); addUsers([user]); partner = user; }
    try { return unwrapDm(await decryptFrom(privKey, partner.publicKey, m.ciphertext, m.iv)); }
    catch { return { text: 'Could not decrypt this message', attachments: [] }; }
  }, [me.id, privKey, addUsers]);

  useEffect(() => {
    for (const list of Object.values(dmRaw)) {
      for (const m of list) {
        if (plainRef.current[m.id] !== undefined || pending.current.has(m.id)) continue;
        pending.current.add(m.id);
        decryptMsg(m).then((t) => setPlain((p) => ({ ...p, [m.id]: t })));
      }
    }
  }, [dmRaw, decryptMsg]);

  // ---------- socket ----------
  useEffect(() => {
    const s = connectSocket();
    socketRef.current = s;
    groupsRef.current.attach(s); // group:* events (messages, key changes, call state) and the group halves of the shared events below
    const unwatch = watchSocket(s); // feeds the "offline / reconnecting" pill

    s.on('connect_error', (e) => { if (e.message === 'unauthorized') logout(); });
    s.on('session:revoked', () => logout()); // "log out everywhere" was used on another device

    s.on('message:new', (m) => {
      if (blockedRef.current.has(m.authorId)) return; // you blocked them: nothing they write shows, counts or alerts
      setChan((p) => ({ ...p, [m.channelId]: mergeById(p[m.channelId] || [], [m]) }));
      const v = viewRef.current;
      const watching = v?.kind === 'server' && !v.lounge && !v.events && v.channelId === m.channelId && !document.hidden;
      if (watching) markRead(m.channelId); // reading it now: the saved position follows
      // The server decides who a message mentions (members only; @everyone only from the owner). Your own settings for the
      // server decide whether it counts and whether it may alert you.
      const sv = serversRef.current.find((x) => x.id === m.serverId), ch = sv?.channels.find((c) => c.id === m.channelId);
      const sp = notePrefsRef.current[m.serverId];
      const kind = np.kindOf(sp, m, me.id);
      const d = m.authorId === me.id ? { count: false, alert: false } : np.decide(sp, m.channelId, kind === 'message' && ch?.type === 'announcements' ? 'announcement' : kind, Date.now());
      if (!watching && d.count) (kind === 'message' ? bump : bumpMention)('c:' + m.channelId);
      if (d.alert && kind !== 'message' && notify.away() && prefsOf().mentions !== false) {
        const who = usersRef.current[m.authorId]?.displayName || 'Someone';
        const text = mentionPreview(plainText(m.content), usersRef.current) || 'Sent an attachment';
        notify.show({
          title: who,
          body: `${sv?.name || 'a server'}${ch ? ' \u00b7 #' + ch.name : ''} \u00b7 ${kind === 'everyone' ? '@everyone' : 'mentioned you'}\n${text.slice(0, 140)}`,
          tag: 'm:' + m.id, target: `c:${m.serverId}:${m.channelId}`, kind: 'mention',
          sender: who, icon: imageUrl(sv?.iconImage) || imageUrl(usersRef.current[m.authorId]?.avatarImage) || undefined, theme: sv?.theme || undefined,
          serverId: m.serverId, channelId: m.channelId, msgId: m.id, read: true, reply: ch?.type === 'announcements' ? undefined : 'inline',
          card: { title: `${sv?.name || 'Server'}${ch ? ' - #' + ch.name : ''}`, body: text.slice(0, CARD_TEXT), icon: imageUrl(usersRef.current[m.authorId]?.avatarImage) || undefined, face: faceOf(usersRef.current[m.authorId]) },
        });
      }
      if (!m.hook && !usersRef.current[m.authorId]) api('/users/' + m.authorId).then((r) => addUsers([r.user])).catch(() => {}); // a webhook is not a user: nothing to fetch
    });

    // closing a conversation on one device closes it on all of them (the messages stay; see POST /api/dms/:id/hide)
    s.on('dm:hidden', ({ userId }) => setConvos((c) => c.filter((x) => x !== userId)));
    s.on('social:changed', () => loadSocial().catch(() => {})); // blocked or muted someone on another device
    s.on('dm:unhidden', ({ userId }) => setConvos((c) => (c.includes(userId) ? c : [userId, ...c])));

    s.on('dm:new', (m) => {
      const partner = m.from === me.id ? m.to : m.from;
      setDmRaw((p) => ({ ...p, [partner]: mergeById(p[partner] || [], [m]) }));
      setConvos((c) => [partner, ...c.filter((x) => x !== partner)]);
      const v = viewRef.current;
      const watching = v?.kind === 'dm' && v.userId === partner && !document.hidden;
      const muted = m.from !== me.id && mutedRef.current.has(partner); // you muted them: the message arrives quietly (no badge, no card)
      if (!watching && m.from !== me.id && !muted) bump('d:' + partner);
      if (m.from !== me.id && !muted && notify.away() && prefsOf().dm !== false) {
        // DMs are encrypted: this device decrypts the text for the notification, the server never sees it
        (async () => {
          const [t, who] = await Promise.all([decryptMsg(m), usersRef.current[partner] || api('/users/' + partner).then((r) => r.user).catch(() => null)]);
          const text = t.invite ? 'Sent you a server invite' : plainText(t.text) || (t.attachments?.length ? 'Sent an attachment' : 'Sent you a message');
          notify.show({ title: who?.displayName || 'New message', body: text.slice(0, 140), tag: 'm:' + m.id, target: 'd:' + partner, kind: 'dm',
            sender: who?.displayName, icon: imageUrl(who?.avatarImage) || undefined, peerId: partner, msgId: m.id, reply: 'open', read: true,
            card: { body: text.slice(0, CARD_TEXT), icon: imageUrl(who?.avatarImage) || undefined, face: faceOf(who) } });
        })().catch(() => {});
      }
      if (!usersRef.current[partner]) api('/users/' + partner).then((r) => addUsers([r.user])).catch(() => {});
    });

    // The next four events are shared with group chats (kind: 'group'); useGroups handles those, so they must not reach the DM code.
    s.on('reaction:update', ({ kind, messageId, reactions }) => {
      if (kind === 'group') return;
      const patch = (store) => {
        const next = {};
        for (const [k, list] of Object.entries(store)) next[k] = list.some((m) => m.id === messageId) ? list.map((m) => (m.id === messageId ? { ...m, reactions } : m)) : list;
        return next;
      };
      if (kind === 'channel') setChan(patch); else setDmRaw(patch);
    });

    s.on('message:edited', ({ kind, message: m }) => {
      if (kind === 'group') return;
      if (kind === 'channel') setChan((p) => ({ ...p, [m.channelId]: (p[m.channelId] || []).map((x) => (x.id === m.id ? { ...x, ...m } : x)) }));
      else {
        const partner = m.from === me.id ? m.to : m.from;
        setPlain((p) => { const n = { ...p }; delete n[m.id]; return n; }); // re-decrypt the new ciphertext
        pending.current.delete(m.id);
        setDmRaw((p) => ({ ...p, [partner]: (p[partner] || []).map((x) => (x.id === m.id ? { ...x, ...m } : x)) }));
      }
    });

    // A poll's tallies changed (someone voted, or it ended). The server sends the whole poll, so replace it as it is.
    s.on('poll:update', ({ channelId, messageId, poll }) => {
      setChan((p) => (p[channelId] && p[channelId].some((x) => x.id === messageId) ? { ...p, [channelId]: p[channelId].map((x) => (x.id === messageId ? { ...x, poll } : x)) } : p));
    });
    // A wheel stopped: the server picked the winner at the poster's time and sends the whole wheel. A card that is showing plays the spin.
    s.on('wheel:update', ({ channelId, messageId, wheel }) => {
      setChan((p) => (p[channelId] && p[channelId].some((x) => x.id === messageId) ? { ...p, [channelId]: p[channelId].map((x) => (x.id === messageId ? { ...x, wheel } : x)) } : p));
    });
    // A call with someone has finished: it becomes a line in that DM ("Voice call · 4 min", "Missed video call").
    s.on('call:log', (rec) => {
      if (rec.group || String(rec.convo || '').startsWith('g:')) return; // a group call: useGroups puts it in that group
      const partner = rec.a === me.id ? rec.b : rec.a;
      setCallsRaw((p) => ({ ...p, [partner]: mergeRecords(p[partner], [rec]) }));
    });

    s.on('message:deleted', ({ kind, messageId, channelId, from, to }) => {
      if (kind === 'group') return;
      if (kind === 'channel') setChan((p) => ({ ...p, [channelId]: (p[channelId] || []).filter((x) => x.id !== messageId) }));
      else {
        const partner = from === me.id ? to : from;
        setDmRaw((p) => ({ ...p, [partner]: (p[partner] || []).filter((x) => x.id !== messageId) }));
      }
    });

    for (const ev of ['call:accepted', 'call:ended', 'call:handled', 'call:signal']) s.on(ev, (p) => callHandleRef.current(ev, p));
    s.on('call:incoming', async (p) => {
      if (!usersRef.current[p.from]) { try { const u = (await api('/users/' + p.from)).user; usersRef.current = { ...usersRef.current, [p.from]: u }; addUsers([u]); } catch { return; } }
      callHandleRef.current('call:incoming', p);
    });
    for (const ev of ['gcall:incoming', 'gcall:signal', 'gcall:left', 'gcall:ended']) s.on(ev, (p) => gcallHandleRef.current(ev, p));
    s.on('disconnect', () => { callHandleRef.current('disconnect'); gcallHandleRef.current('disconnect'); });
    // An announcement notifies every member, whichever channel they are looking at.
    s.on('announcement:new', async ({ serverId, channelId, messageId, authorId }) => {
      if (authorId === me.id || blockedRef.current.has(authorId)) return;
      const sv = serversRef.current.find((x) => x.id === serverId), ch = sv?.channels.find((c) => c.id === channelId);
      if (!sv || !ch) return;
      if (!np.decide(notePrefsRef.current[serverId], channelId, 'announcement', Date.now()).alert) return; // muted, "nothing", or announcements switched off for this server
      const v = viewRef.current;
      if (v?.kind === 'server' && !v.lounge && v.channelId === channelId && !document.hidden) return; // already reading it
      const title = `${sv.name} · #${ch.name}`;
      let body = 'New announcement', full = body;
      try {
        const m = (await api(`/channels/${channelId}/messages`)).messages.find((x) => x.id === messageId);
        if (m?.content) { body = m.content.slice(0, 140); full = mentionPreview(plainText(m.content), usersRef.current) || body; }
      } catch { /* keep the default */ }
      setToast({ key: messageId, serverId, channelId, title, body });
      if (notify.away() && prefsOf().announcements !== false) notify.show({ title: usersRef.current[authorId]?.displayName || sv.name, body: `${title} \u00b7 announcement\n${body}`, tag: 'm:' + messageId, target: `c:${serverId}:${channelId}`, kind: 'announcement', sender: usersRef.current[authorId]?.displayName || sv.name, icon: imageUrl(sv.iconImage) || undefined, theme: sv.theme || undefined, serverId, channelId, msgId: messageId, read: true,
        card: { title: `${sv.name} - #${ch.name}`, body: full.slice(0, CARD_TEXT), icon: imageUrl(usersRef.current[authorId]?.avatarImage) || undefined, face: faceOf(usersRef.current[authorId]) } });
    });
    // An event reminder ("Game night · Starts in 15 minutes"): a banner with a one-tap Join voice button, and a system notification when Aduna is not in front.
    s.on('gathering:reminder', ({ serverId, gatheringId, kind, title, text, serverName, channelId }) => {
      const sv = serversRef.current.find((x) => x.id === serverId);
      if (!sv) return;
      const key = gatheringId + ':' + kind;
      setEvToast({ key, serverId, channelId, title, text: `${serverName || sv.name} \u00b7 ${text}` });
      if (notify.away() && prefsOf().announcements !== false) notify.show({ title, body: `${sv.name} \u00b7 ${text}`, tag: 'ev:' + key, target: channelId ? `v:${serverId}:${channelId}` : `e:${serverId}`, kind: 'announcement', sender: sv.name, icon: imageUrl(sv.iconImage) || undefined, theme: sv.theme || undefined, serverId });
    });
    s.on('credits:update', ({ balance: b, delta, reason }) => {
      setBalance(b); setCreditsRev((n) => n + 1);
      if (delta > 0 && (reason === 'message' || reason === 'purchase' || reason === 'artist')) setGain({ key: Date.now(), delta });
    });
    s.on('storage:update', (v) => setStorage(v));
    s.on('friends:changed', () => loadFriends().catch(() => {}));
    // your other devices: a change of settings, or a channel read there
    s.on('notif:prefs', ({ serverId, prefs, counts }) => {
      setNotePrefs((p) => { const n = { ...p }; if (prefs && Object.keys(prefs).length) n[serverId] = prefs; else delete n[serverId]; return n; });
      const sv = serversRef.current.find((x) => x.id === serverId);
      if (sv) applyCounts(counts || {}, new Set(sv.channels.map((c) => 'c:' + c.id)));
    });
    s.on('notif:read', ({ channelIds }) => {
      const keys = new Set((channelIds || []).map((id) => 'c:' + id));
      const drop = (p) => { const n = {}; let hit = false; for (const [k, x] of Object.entries(p)) { if (keys.has(k)) hit = true; else n[k] = x; } return hit ? n : p; };
      setUnread(drop); setMentions(drop);
    });
    let connectedBefore = false; // after a dropped connection, messages that arrived meanwhile are counted again from the server
    s.on('connect', () => { if (connectedBefore) { loadNotes().catch(() => {}); setSyncTick((n) => n + 1); } connectedBefore = true; });
    s.on('presence', ({ userId, status }) => setPresence((p) => ({ ...p, [userId]: status })));
    s.on('user:update', (u) => { addUsers([u]); if (u.id === me.id) setMe((m) => ({ ...m, ...u })); });
    s.on('rail:update', (layout) => setMe((m) => (m ? { ...m, railLayout: layout } : m))); // the server bar's folders changed on another device
    s.on('features:update', (f) => setMe((m) => (m ? { ...m, features: f || {} } : m))); // a feature was tested, released or pulled back (server/features.js)
    s.on('releases:update', () => window.dispatchEvent(new Event('aduna:releases'))); // a creator published or pulled back a release: What's new reloads (WhatsNew.jsx)
    s.on('links:update', () => window.dispatchEvent(new Event('aduna:links'))); // a creator changed the unsafe link blocklist: links are checked again (LinkGuard.jsx)
    s.on('server:update', (sv) => {
      setServers((prev) => (prev.some((x) => x.id === sv.id) ? prev.map((x) => (x.id === sv.id ? sv : x)) : [...prev, sv]));
      addUsers(sv.members);
    });
    s.on('bot:update', (b) => window.dispatchEvent(new CustomEvent('aduna:bot', { detail: b }))); // Settings > Developer listens
    s.on('server:removed', ({ serverId, reason, name }) => { // you were kicked, or the owner deleted the server
      setServers((prev) => prev.filter((x) => x.id !== serverId));
      setModal((m) => (m && ['serverSettings', 'invite', 'boost', 'notes', 'onboarding', 'channel', 'category'].includes(m.type) ? null : m));
      if (reason === 'deleted') showToast(`${name || 'A server'} was deleted by its owner.`);
      setView((v) => (v?.kind === 'server' && v.serverId === serverId ? { kind: 'dm', userId: null } : v));
      setShowList(true);
    });
    s.on('typing', ({ channelId, dmWith, groupId, userId }) => {
      const key = groupId ? 'g:' + groupId : channelId || 'dm:' + dmWith;
      setTyping((p) => ({ ...p, [key]: { ...(p[key] || {}), [userId]: Date.now() + 3500 } }));
    });

    const iv = setInterval(() => tick((n) => n + 1), 1000);
    return () => { clearInterval(iv); unwatch(); s.disconnect(); };
  }, [me.id, setMe, addUsers, logout, loadFriends, loadNotes, loadSocial]);

  const voice = useVoice({ socketRef, ready: me.id, isPlus: () => !!meRef.current?.plus, boostLevel: (serverId) => boostLevelNow(serversRef.current.find((x) => x.id === serverId)), canShare: () => hasFeature(meRef.current, SHARE_FEATURE), canZoom: () => hasFeature(meRef.current, ZOOM_FEATURE) });
  useEffect(() => { if (!toast) return undefined; const t = setTimeout(() => setToast(null), 8000); return () => clearTimeout(t); }, [toast]);
  useEffect(() => { if (!evToast) return undefined; const t = setTimeout(() => setEvToast(null), 60000); return () => clearTimeout(t); }, [evToast]);

  // ---------- load history when the view changes ----------
  // A chat opens with its newest page (history.js). Scrolling to the top loads the page before it (loadOlder), search loads the whole chat
  // (loadAllHistory), and leaving the chat trims it back to its newest page, so scroll-back does not pile up in memory.
  const [loadedKeys, setLoadedKeys] = useState({}); // 'c:<channel>' / 'd:<user>' whose history has come back at least once (so the chat shows a skeleton, not "No messages yet", until then)
  const markLoaded = (key) => setLoadedKeys((p) => (p[key] ? p : { ...p, [key]: true }));
  const [olderLeft, setOlderLeft] = useState({}); // chat key -> true while the server has older messages than the ones held
  const setOlder = (key, more) => setOlderLeft((p) => (p[key] === more ? p : { ...p, [key]: more }));
  const historyOf = useRef({}); // chat key -> the list held right now, read by loadOlder (set below, every render)
  const olderBusy = useRef({}); // chat key -> the page request in flight, so a fast scroll does not ask twice
  // one page older than what is held for this chat, merged in; resolves to whether more is left
  const loadOlder = useCallback((key, limit = PAGE) => {
    if (olderBusy.current[key]) return olderBusy.current[key];
    const id = key.slice(2), q = olderQuery(historyOf.current[key], limit);
    const here = () => openChatKey.current === key; // a page that lands after you left is thrown away
    const run = (key[0] === 'c' ? api(`/channels/${id}/messages${q}`).then((r) => { if (here()) setChan((p) => ({ ...p, [id]: mergeById(p[id] || [], r.messages) })); return !!r.more; })
      : key[0] === 'd' ? api(`/dms/${id}/messages${q}`).then((r) => { if (here()) setDmRaw((p) => ({ ...p, [id]: mergeById(p[id] || [], r.messages) })); return !!r.more; })
      : groupsRef.current.loadMessages(id, q).then((r) => r.more))
      .then((more) => { setOlder(key, more); return more; })
      .finally(() => { delete olderBusy.current[key]; });
    olderBusy.current[key] = run;
    return run;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Search: every message of the chat, a big page at a time. Stops if you close the search or leave the chat.
  const loadAllHistory = useCallback(async (key, wanted) => {
    while (wanted() && openChatKey.current === key) {
      if (!(await loadOlder(key, SEARCH_PAGE))) return;
      await new Promise((r) => setTimeout(r, 0)); // let React render the merged page so the next cursor starts from it
    }
  }, [loadOlder]);
  // Leaving a chat: back to its newest page. Decrypted text of the dropped DM messages is forgotten too.
  const trimHistory = useCallback((key) => {
    const id = key.slice(2), held = historyOf.current[key];
    if (!held || held.length <= PAGE) return;
    if (key[0] === 'c') setChan((p) => ({ ...p, [id]: keepNewest(p[id]).list }));
    else if (key[0] === 'd') {
      const { dropped } = keepNewest(held);
      for (const mid of dropped) pending.current.delete(mid);
      setPlain((p) => { const n = { ...p }; for (const mid of dropped) delete n[mid]; return n; });
      setDmRaw((p) => ({ ...p, [id]: keepNewest(p[id]).list }));
    } else groupsRef.current.trimMessages(id, PAGE);
    setOlder(key, true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const openChatKey = useRef(null);
  useEffect(() => {
    const key = !view ? null : view.kind === 'server' ? 'c:' + view.channelId : view.userId ? 'd:' + view.userId : view.groupId ? 'g:' + view.groupId : null;
    if (openChatKey.current && openChatKey.current !== key) trimHistory(openChatKey.current);
    openChatKey.current = key;
    if (!view) return;
    if (view.kind === 'server') {
      if (!view.lounge && !view.events) { clearUnread('c:' + view.channelId); markRead(view.channelId); } // with the Lounge or Events tab open that channel is not being read (it still loads, so it is ready)
      api(`/channels/${view.channelId}/messages`).then((r) => { setChan((p) => ({ ...p, [view.channelId]: mergeById(p[view.channelId] || [], r.messages) })); setOlder(key, !!r.more); }).catch(() => {}).finally(() => markLoaded('c:' + view.channelId));
    } else if (view.userId) {
      clearUnread('d:' + view.userId);
      api(`/dms/${view.userId}/messages`).then((r) => { setDmRaw((p) => ({ ...p, [view.userId]: mergeById(p[view.userId] || [], r.messages) })); setOlder(key, !!r.more); }).catch(() => {}).finally(() => markLoaded('d:' + view.userId));
      api(`/dms/${view.userId}/calls`).then((r) => setCallsRaw((p) => ({ ...p, [view.userId]: mergeRecords(p[view.userId], r.calls) }))).catch(() => {});
    } else if (view.groupId) {
      clearUnread('g:' + view.groupId);
      groupsRef.current.loadMessages(view.groupId).then((r) => setOlder(key, r.more)).catch(() => {}).finally(() => markLoaded('g:' + view.groupId));
    }
  }, [view?.kind, view?.channelId, view?.lounge, view?.events, view?.userId, view?.groupId, syncTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // Coming back to the tab counts as reading whatever channel / DM is open (messages that arrived while it was hidden were badged).
  useEffect(() => {
    const seen = () => {
      if (document.hidden) return;
      const v = viewRef.current;
      if (v?.kind === 'server') { if (!v.lounge && !v.events) { clearUnread('c:' + v.channelId); markRead(v.channelId); } }
      else if (v?.kind === 'dm' && v.userId) clearUnread('d:' + v.userId);
      else if (v?.kind === 'dm' && v.groupId) clearUnread('g:' + v.groupId);
    };
    document.addEventListener('visibilitychange', seen);
    return () => document.removeEventListener('visibilitychange', seen);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- notifications: tapping one opens that chat; the app icon shows a count ----------
  // targets: 'c:<serverId>:<channelId>' (a channel), 'd:<userId>' (a DM), 'f' (friend requests)
  const focusComposer = () => { // the Reply button of a notification: open the chat with the keyboard ready (the box is the last textarea on the page)
    for (const ms of [250, 700]) setTimeout(() => { const all = document.querySelectorAll('textarea.composer'); all[all.length - 1]?.focus(); }, ms);
  };
  const openTarget = async (t, { focus = false } = {}) => {
    if (focus) focusComposer();
    const [kind, a, b] = String(t || '').split(':');
    if (kind === 'c' || kind === 'v') { // 'v' is an event reminder for a voice channel: it opens the channel, one tap on Join voice from there
      const sv = serversRef.current.find((x) => x.id === a);
      if (!sv || !sv.channels.some((c) => c.id === b)) return;
      lastChan.current[sv.id] = b;
      setView({ kind: 'server', serverId: sv.id, channelId: b }); setShowList(false); setMembersOpen(false);
    } else if (kind === 'e') { // 'e:<serverId>' the Events page of that server
      const sv = serversRef.current.find((x) => x.id === a);
      if (!sv) return;
      const cid = lastChan.current[sv.id] && sv.channels.some((c) => c.id === lastChan.current[sv.id]) ? lastChan.current[sv.id] : sv.channels[0]?.id;
      setView({ kind: 'server', serverId: sv.id, channelId: cid, events: true }); setShowList(false); setMembersOpen(false);
    } else if (kind === 'd' && /^[0-9a-f]{16}$/.test(a || '')) {
      let u = usersRef.current[a];
      if (!u) { try { u = (await api('/users/' + a)).user; } catch { return; } }
      openDm(u);
    } else if (kind === 'g' && /^[0-9a-f]{16}$/.test(a || '')) {
      if (groupsRef.current.byId[a]) openGroup(a);
      else if (!groupsRef.current.ready) pendingGroup.current = a; // the app has just opened: open it as soon as the group list is here
    } else if (kind === 'f') { setView({ kind: 'dm', userId: null }); setShowList(false); }
  };
  openTargetRef.current = openTarget;
  useEffect(() => {
    if (!groups.ready || !pendingGroup.current) return;
    const id = pendingGroup.current; pendingGroup.current = null;
    if (groups.byId[id]) openGroup(id);
  }, [groups.ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // the app was opened by tapping a notification (/?n=..., or the older /app?n=...)
    if (!loaded || !pendingNav.current) return;
    const t = pendingNav.current; pendingNav.current = null;
    const focus = pendingFocus.current; pendingFocus.current = false;
    history.replaceState(null, '', '/');
    openTargetRef.current(t, { focus });
  }, [loaded]);
  useEffect(() => { // Android app: a notification tapped while the app was closed (it fired before this page was ready)
    if (!loaded) return;
    const t = notify.takePendingOpen();
    if (t) openTargetRef.current(t);
  }, [loaded]);
  useEffect(() => { // ...or was already open: the service worker / desktop app / page tells it where to go
    const fromSw = (e) => {
      if (e.data?.type === 'aduna:open') openTargetRef.current(e.data.target, { focus: !!e.data.focus });
      // "Mark as read" on a notification: a DM's unread count lives only in this page (DMs are end-to-end encrypted), channels are told by the server (notif:read)
      else if (e.data?.type === 'aduna:read' && /^[dg]:[0-9a-f]{16}$/.test(e.data.target || '')) clearUnread(e.data.target);
    };
    const fromPage = (e) => { notify.takePendingOpen(); openTargetRef.current(e.detail); };
    navigator.serviceWorker?.addEventListener('message', fromSw);
    window.addEventListener('aduna:open', fromPage);
    const off = window.adunaDesktop?.onClick?.((t) => openTargetRef.current(t));
    return () => { navigator.serviceWorker?.removeEventListener('message', fromSw); window.removeEventListener('aduna:open', fromPage); off?.(); };
  }, []);
  useGameDetection(me?.id, me?.showActivity !== false); // desktop app: "Playing ..." found automatically, like Discord (client/src/Activity.jsx)
  useEffect(() => { // keep this device's push subscription fresh (browsers rotate them now and then)
    if (notify.pushSupported() && notify.permission() === 'granted') notify.subscribe().catch(() => {});
  }, []);
  const badgeCount = Object.values(mentions).reduce((n, x) => n + x, 0) + Object.entries(unread).reduce((n, [k, x]) => n + (k.startsWith('d:') || k.startsWith('g:') ? x : 0), 0) + fr.incoming.length;
  useEffect(() => { notify.setBadge(badgeCount); }, [badgeCount]);

  // ---------- derived ----------
  const server = view?.kind === 'server' ? servers.find((s) => s.id === view.serverId) : null;
  // Server onboarding: ask the questions when you open a server that has them on and you have not answered (once per visit if you may skip).
  const onbAsked = useRef(new Set());
  const onbOn = !!server?.onboarding?.enabled;
  useEffect(() => {
    if (!server || !onbOn) return undefined;
    let live = true;
    api(`/servers/${server.id}/onboarding`).then((st) => {
      if (!live || st.done) return;
      if (ownerOrCo(server, me.id)) return; // the owner and co-owners wrote the questions (or can open them from the server menu)
      if (st.blocking || !onbAsked.current.has(server.id)) {
        onbAsked.current.add(server.id);
        // never replace a screen the person is already using (for example Server settings while an admin edits the questions)
        setModal((m) => (m && !(st.blocking && m.type !== 'serverSettings') ? m : { type: 'onboarding', serverId: server.id, state: st }));
      }
    }).catch(() => {});
    return () => { live = false; };
  }, [server?.id, onbOn]); // eslint-disable-line react-hooks/exhaustive-deps
  const openOnboarding = () => api(`/servers/${server.id}/onboarding`).then((st) => setModal({ type: 'onboarding', serverId: server.id, state: st })).catch((e) => showToast(e.message, 'error'));
  const channel = server?.channels.find((c) => c.id === view.channelId);
  // The Lounge tab (the server's info page) sits above the channels. Its view keeps a channelId (the channel you were in) so everything that expects one
  // keeps working; view.lounge says the page is the one on screen. People without Manage server only get the tab while it is switched on.
  const loungeVisible = !!server && (!!server.lounge?.enabled || can(server, me.id, 'manageServer'));
  const loungeOpen = !!view?.lounge && loungeVisible;
  const openLounge = () => { setView({ kind: 'server', serverId: server.id, channelId: view.channelId, lounge: true }); setShowList(false); setMembersOpen(false); };
  // The Events tab (server.gatherings): like the Lounge it keeps the channelId you were in, view.events says the page is on screen.
  const eventsOpen = !!server && !!view?.events;
  const openEvents = () => { setView({ kind: 'server', serverId: server.id, channelId: view.channelId, events: true }); setShowList(false); setMembersOpen(false); };
  // The one-tap button: go to the voice channel and be in it (the voice panel shows who is there)
  const joinEventVoice = (sv, ch) => {
    lastChan.current[sv.id] = ch.id;
    setView({ kind: 'server', serverId: sv.id, channelId: ch.id }); setShowList(false); setMembersOpen(false);
    voice.actions.join(ch.id, sv.id);
  };
  const dmUser = view?.kind === 'dm' && view.userId ? users[view.userId] : null;
  const group = view?.kind === 'dm' && view.groupId ? groups.byId[view.groupId] || null : null; // the group chat on screen
  const stageHere = !!dmUser && inCall(call.call) && call.call.peerId === dmUser.id; // the call is drawn in this conversation
  const gStageHere = !!group && inGroupCall(gcall.gcall) && gcall.gcall.groupId === group.id; // ...or the group call
  const goToCall = (peerId) => { setView({ kind: 'dm', userId: peerId }); setShowList(false); setMembersOpen(false); };
  const openGroup = (id) => { setView({ kind: 'dm', userId: null, groupId: id }); setShowList(false); setMembersOpen(false); setModal(null); };

  // On a server page the app fades to that server's theme; anywhere else (DMs, friends) it fades back to yours.
  // While the owner is in server settings, that screen previews the draft theme itself, so leave it alone.
  const serverThemeKey = server?.theme ? JSON.stringify(server.theme) : '';
  const editingServer = modal?.type === 'serverSettings';
  useEffect(() => {
    if (!editingServer) setServerTheme(serverThemeKey ? JSON.parse(serverThemeKey) : null);
  }, [serverThemeKey, editingServer]);

  const openKey = !view ? null : view.kind === 'server' ? 'c:' + view.channelId : view.userId ? 'd:' + view.userId : view.groupId ? 'g:' + view.groupId : null;
  if (openKey) historyOf.current[openKey] = (openKey[0] === 'c' ? chan : openKey[0] === 'd' ? dmRaw : groups.raw)[openKey.slice(2)];
  const historyProps = (key) => ({ hasOlder: !!olderLeft[key], onOlder: () => loadOlder(key), onSearchAll: (wanted) => loadAllHistory(key, wanted) });

  const messages = useMemo(() => {
    if (view?.kind === 'server') return (chan[view.channelId] || []).filter((m) => !blockedIds.has(m.authorId)); // messages from people you blocked are not shown
    if (group) return groups.messagesFor(group.id);
    if (dmUser) {
      const texts = (dmRaw[dmUser.id] || []).map((m) => ({ id: m.id, authorId: m.from, content: plain[m.id]?.text ?? '…', attachments: plain[m.id]?.attachments, invite: plain[m.id]?.invite, replyTo: m.replyTo, reactions: m.reactions, createdAt: m.createdAt, editedAt: m.editedAt }));
      return withCalls(texts, callsRaw[dmUser.id]); // finished calls sit between the messages, by the time they ended
    }
    return [];
  }, [view, chan, dmRaw, callsRaw, plain, dmUser, group, groups.messagesFor, blockedIds]);

  const typingKey = view?.kind === 'server' ? view.channelId : group ? 'g:' + group.id : dmUser ? 'dm:' + dmUser.id : null;
  const typingNames = Object.entries(typing[typingKey] || {}).filter(([uid, t]) => uid !== me.id && t > Date.now()).map(([uid]) => users[uid]?.displayName || 'Someone');

  const openServer = (s) => {
    const cid = lastChan.current[s.id] && s.channels.some((c) => c.id === lastChan.current[s.id]) ? lastChan.current[s.id] : s.channels[0]?.id;
    setView({ kind: 'server', serverId: s.id, channelId: cid });
    setShowList(true); setMembersOpen(false);
  };
  const openChannel = (c) => { lastChan.current[server.id] = c.id; setView({ kind: 'server', serverId: server.id, channelId: c.id }); setShowList(false); setMembersOpen(false); };
  // The X on a conversation in the sidebar: it leaves the list, nothing is deleted. It comes back when they message you or when you open it
  // again (the + button, Friends, a profile, Ctrl+K), see openDm. The X on a group chat is different: it leaves the group, after a confirm.
  const hideDm = (id) => {
    setConvos((c) => c.filter((x) => x !== id));
    clearUnread('d:' + id);
    if (viewRef.current?.kind === 'dm' && viewRef.current.userId === id) setView({ kind: 'dm', userId: null }); // it was open: go back to Friends
    api(`/dms/${id}/hide`, { method: 'POST' }).catch(() => {});
  };
  const leaveGroupRow = async (g) => {
    const title = groups.titleFor(g.id);
    const last = g.members.length <= 2;
    if (!(await askConfirm({ title: 'Leave group', body: last ? `If you leave, ${title} is deleted, because only one other person would be left. Continue?` : `Leave ${title}? You will not be able to read new messages, and the others keep the history.`, confirmLabel: 'Leave', danger: true }))) return;
    try { await groups.leave(g.id); } catch (e) { showToast(e.message, 'error'); }
  };
  const openDm = (u) => {
    addUsers([u]);
    if (!convos.includes(u.id)) api(`/dms/${u.id}/unhide`, { method: 'POST' }).catch(() => {}); // not in the list: it may have been closed, so bring it back for good
    setConvos((c) => (c.includes(u.id) ? c : [u.id, ...c]));
    setView({ kind: 'dm', userId: u.id });
    setShowList(false);
    setModal(null);
  };
  const showUser = async (id) => {
    if (!usersRef.current[id]) { try { addUsers([(await api('/users/' + id)).user]); } catch { return; } }
    setModal({ type: 'user', id });
  };

  // ---------- right-click menus (ContextMenu.jsx) ----------
  // A person: on a message's name or picture, a member in the list, a row in Friends. Kick only shows when the server would allow it.
  const userMenu = (e, id) => {
    const u = users[id] || server?.members.find((x) => x.id === id);
    if (!u) return;
    const rel = relationOf(id);
    const isMe = id === me.id;
    const canKickThem = !!server && !isMe && !u.bot && server.members.some((x) => x.id === id) && !ownerOrCo(server, id)
      && can(server, me.id, 'kickMembers') && (ownerOrCo(server, me.id) || rankOf(server, id) > rankOf(server, me.id));
    ctxMenu.open(e, {
      header: <><Avatar user={u} size={32} /><div className="cmenu-who"><b>{u.displayName}</b>{u.username && <span className="small muted">@{u.username}</span>}</div></>,
      items: [
        { label: 'View profile', icon: 'user', onClick: () => { setMembersOpen(false); showUser(id); } },
        !isMe && !u.bot && { label: 'Message', icon: 'message', onClick: () => openDm(users[id] || u) },
        rel === 'none' && !u.bot && { label: 'Add friend', icon: 'plus', onClick: () => requestFriend(u.username).catch((err) => showToast(err.message, 'error')) },
        rel === 'incoming' && { label: 'Accept friend request', icon: 'check', onClick: () => acceptFriend(id) },
        rel === 'friend' && { label: 'Remove friend', icon: 'close', onClick: async () => { if (await askConfirm({ title: 'Remove friend', body: `Remove ${u.displayName} from your friends?`, confirmLabel: 'Remove', danger: true })) removeFriend(id); } },
        u.username && { label: 'Copy username', icon: 'copy', onClick: () => ctxMenu.copy('@' + u.username) },
        !isMe && !u.bot && 'sep',
        !isMe && !u.bot && { label: mutedIds.has(id) ? 'Unmute messages' : 'Mute messages', icon: mutedIds.has(id) ? 'bell' : 'belloff', onClick: () => toggleMute(u) },
        !isMe && (blockedIds.has(id)
          ? { label: 'Unblock', icon: 'check', onClick: () => unblockUser(u) }
          : { label: 'Block', icon: 'close', danger: true, onClick: () => blockUser(u) }),
        canKickThem && 'sep',
        canKickThem && { label: 'Kick from server', icon: 'close', danger: true, onClick: () => setModal({ type: 'kick', id }) },
      ],
    });
  };
  const channelMenu = (e, c) => {
    const arranges = can(server, me.id, 'manageChannels');
    ctxMenu.open(e, {
      items: [
        { label: 'Mark all as read', icon: 'check', onClick: () => markServerRead(server) },
        { label: 'Notification settings', icon: 'bell', onClick: () => setModal({ type: 'notes', channelId: c.id }) },
        { label: 'Copy channel name', icon: 'copy', onClick: () => ctxMenu.copy(c.name) },
        'sep',
        (arranges || can(server, me.id, 'manageRoles')) && { label: 'Channel settings', icon: 'gear', onClick: () => setModal({ type: 'channelSettings', serverId: server.id, id: c.id }) },
        arranges && { label: 'Create channel', icon: 'plus', onClick: () => setModal({ type: 'channel', categoryId: c.categoryId }) },
      ],
    });
  };
  const categoryMenu = (e, cat) => {
    if (!can(server, me.id, 'manageChannels')) return;
    ctxMenu.open(e, {
      items: [
        { label: 'Category settings', icon: 'gear', onClick: () => setModal({ type: 'categorySettings', serverId: server.id, id: cat.id }) },
        { label: 'Create channel', icon: 'plus', onClick: () => setModal({ type: 'channel', categoryId: cat.id }) },
      ],
    });
  };

  // ---------- actions ----------
  const sendMsg = async (text, replyTo, atts = [], typing) => {
    const s = socketRef.current;
    if (view.kind === 'server') return emitAck(s, 'message:send', { channelId: view.channelId, content: text, replyTo, attachments: atts, typing });
    if (group) return groups.send(group.id, text, atts, replyTo);
    const enc = await encryptFor(privKey, dmUser.publicKey, wrapDm(text, atts));
    // The server cannot read the message, so the phone notification would only say who wrote. If they left "Show message text in
    // notifications" on (the default), attach a plain preview for that one push (the server never stores it).
    const preview = dmUser.dmPreview !== false ? (plainText(text) || '').slice(0, DM_PREVIEW) : '';
    return emitAck(s, 'dm:send', { to: dmUser.id, ...enc, replyTo, files: atts.map((a) => a.id).filter(Boolean), quest: questHint(text, atts), ...(preview ? { preview } : {}) });
  };
  // The getting-started list ticks "Say hello" once a message has gone out (FirstRun.jsx keeps the flag in this browser).
  const send = async (...args) => { const r = await sendMsg(...args); markSaidHello(me.id); return r; };
  // A poll is a channel message with no text; the server cleans it (polls.js) and sends it back to everyone through message:new.
  const sendPoll = (poll) => emitAck(socketRef.current, 'message:send', { channelId: view.channelId, content: '', poll });
  const votePoll = (messageId, options) => emitAck(socketRef.current, 'poll:vote', { messageId, options });
  const closePoll = (messageId) => emitAck(socketRef.current, 'poll:close', { messageId });
  // A wheel is a channel message with no text; the server cleans it (wheels.js) and spins it at the chosen time.
  const sendWheel = (wheel) => emitAck(socketRef.current, 'message:send', { channelId: view.channelId, content: '', wheel });
  const react = (messageId, emoji) => (group ? groups.react(messageId, emoji)
    : emitAck(socketRef.current, 'reaction:toggle', { kind: view.kind === 'server' ? 'channel' : 'dm', messageId, emoji }).catch(() => {}));
  const editMsg = async (messageId, text) => {
    const s = socketRef.current;
    if (view.kind === 'server') return emitAck(s, 'message:edit', { kind: 'channel', messageId, content: text });
    if (group) return groups.edit(messageId, text);
    const enc = await encryptFor(privKey, dmUser.publicKey, wrapDm(text, plainRef.current[messageId]?.attachments, plainRef.current[messageId]?.invite));
    return emitAck(s, 'message:edit', { kind: 'dm', messageId, ...enc });
  };
  const deleteMsg = (messageId) => (group ? groups.remove(messageId) : emitAck(socketRef.current, 'message:delete', { kind: view.kind === 'server' ? 'channel' : 'dm', messageId }));
  const pinMsg = (m, pinned) => emitAck(socketRef.current, 'message:pin', { messageId: m.id, pinned }).catch((e) => showToast(e.message || 'Could not do that. Try again.', 'error'));
  const onTyping = () => { if (group) groups.typing(group.id); else socketRef.current?.emit('typing', view.kind === 'server' ? { channelId: view.channelId } : { to: dmUser.id }); };

  // group actions (the dialogs are in Groups.jsx; the encryption is in useGroups.js)
  const createGroup = async (people, name) => { const g = await groups.create(people, name); openGroup(g.id); };
  const refreshKeys = async (id) => {
    if (!(await askConfirm({ title: 'Refresh keys', body: 'This makes a fresh set of keys for everyone in the group. Because you cannot read the group on this device, its name is reset too. Another member who can read it would normally do this for you. Continue?', confirmLabel: 'Refresh keys' }))) return;
    try { await groups.rekey(id); showToast('Keys refreshed'); } catch (e) { showToast(e.message || 'Could not refresh the keys', 'error'); }
  };

  const requestFriend = async (username) => { const r = await api('/friends/request', { method: 'POST', body: { username } }); await loadFriends(); return r; };
  const acceptFriend = (id) => api(`/friends/${id}/accept`, { method: 'POST' }).then(loadFriends).catch((e) => showToast(e.message, 'error'));
  const removeFriend = (id) => api(`/friends/${id}`, { method: 'DELETE' }).then(loadFriends).catch((e) => showToast(e.message, 'error'));
  // block / mute: the server answers with both lists. Blocking also ends the friendship, so the friends list is reloaded.
  const applySocial = (r) => { setSocial({ blocked: r.blocked || [], muted: r.muted || [] }); addUsers([...(r.blocked || []), ...(r.muted || [])]); };
  const blockUser = async (u) => {
    if (!(await askConfirm({ title: `Block ${u.displayName}`, body: `They won’t be able to message or call you, you won’t see what they write in servers, and you’ll stop being friends. You can unblock them any time from Friends > Blocked.`, confirmLabel: 'Block', danger: true }))) return;
    try {
      applySocial(await api(`/blocks/${u.id}`, { method: 'POST' }));
      setConvos((c) => c.filter((x) => x !== u.id));
      clearUnread('d:' + u.id);
      await loadFriends();
      showToast(`Blocked ${u.displayName}`);
    } catch (e) { showToast(e.message, 'error'); }
  };
  const unblockUser = (u) => api(`/blocks/${u.id}`, { method: 'DELETE' }).then((r) => { applySocial(r); showToast(`Unblocked ${u.displayName}`); }).catch((e) => showToast(e.message, 'error'));
  const toggleMute = (u) => api(`/dm-mutes/${u.id}`, { method: mutedIds.has(u.id) ? 'DELETE' : 'POST' }).then((r) => { applySocial(r); clearUnread('d:' + u.id); }).catch((e) => showToast(e.message, 'error'));
  const relationOf = (id) => id === me.id ? 'self' : fr.friends.some((u) => u.id === id) ? 'friend'
    : fr.incoming.some((x) => x.user.id === id) ? 'incoming' : fr.outgoing.some((x) => x.user.id === id) ? 'outgoing' : 'none';

  const leaveServer = async () => {
    const iOwn = server.ownerId === me.id;
    if (iOwn && server.members.length > 1) { // the owner must hand the server over (or delete it) first
      showToast('You own this server. Transfer ownership to another member, or delete the server, before you leave.', 'error');
      setModal({ type: 'serverSettings', tab: 'ownership' });
      return;
    }
    const sure = await askConfirm({
      title: iOwn ? 'Delete server' : 'Leave server',
      body: iOwn ? `You are the only member, so leaving deletes ${server.name}. Continue?` : `Leave ${server.name}?`,
      confirmLabel: iOwn ? 'Delete server' : 'Leave',
      danger: true,
    });
    if (!sure) return;
    try {
      await api(`/servers/${server.id}/leave`, { method: 'POST' });
      const rest = servers.filter((s) => s.id !== server.id);
      setServers(rest);
      rest[0] ? openServer(rest[0]) : (setView({ kind: 'dm', userId: null }), setShowList(true));
    } catch (e) { showToast(e.message, 'error'); }
  };

  // Direct invite: a normal end-to-end encrypted DM containing the invite link; the receiver's client draws the join box.
  const sendInvite = async (friend, link) => {
    const enc = await encryptFor(privKey, friend.publicKey, wrapDm(link, [], undefined));
    await emitAck(socketRef.current, 'dm:send', { to: friend.id, ...enc, files: [] });
  };
  const onInviteJoined = (sv) => { setServers((p) => (p.some((x) => x.id === sv.id) ? p : [...p, sv])); addUsers(sv.members); openServer(sv); };
  const closeInviteLink = () => setModal((m) => (m?.type === 'inviteLink' ? null : m)); // joined or opened from the box a pressed invite link shows
  const inviteCtx = { servers, onJoined: (sv) => { onInviteJoined(sv); closeInviteLink(); }, onOpen: (sv) => { openServer(sv); closeInviteLink(); } };

  const fmtN = (n) => (n >= np.MAX_COUNT ? np.MAX_COUNT + '+' : n); // badges stop at 99+
  const totalUnreadFor = (s) => s.channels.reduce((n, c) => n + (unread['c:' + c.id] || 0), 0);
  const unreadCountsAll = (sv, ch) => { const e = np.effective(notePrefs[sv.id], ch.id, Date.now()); return e.level === 'all' && !e.muted; }; // the unread number counts every message only then
  const totalMentionsFor = (s) => s.channels.reduce((n, c) => n + (mentions['c:' + c.id] || 0), 0);
  const dmUnread = Object.entries(unread).filter(([k]) => k.startsWith('d:') || k.startsWith('g:')).reduce((n, [, v]) => n + v, 0);
  const myPresence = me.status === 'invisible' ? 'offline' : me.status;
  const statusOf = (id) => presence[id] || 'offline';

  const members = server ? [...server.members].sort((a, b) => a.displayName.localeCompare(b.displayName)) : [];
  // the member list: owner, then each role (highest first) for people who are online, then everyone else online, then offline; the search box narrows it
  const memberView = server ? memberGroups(server, members, (id) => statusOf(id) !== 'offline', (m) => ((users[m.id] || m).displayName || '') + ' ' + ((users[m.id] || m).username || ''), memberQ) : { groups: [], total: 0 };

  // ---------- drag and drop (owner): reorder channels and categories, move channels between categories ----------
  const dragRef = useRef(null);
  const [dragging, setDragging] = useState(false); // while dragging, the ungrouped header always shows so channels can be dropped back into it
  const [mark, setMark] = useState(null); // { kind: 'chan' | 'cat', id, pos: 'before' | 'after' | 'into' | 'end' } drop indicator
  const applyLayout = async (next) => {
    if (!server) return;
    const before = server, cur = layoutOf(server);
    if (sameLayout(cur, next)) return;
    const byId = new Map(server.channels.map((c) => [c.id, c])), catById = new Map((server.categories || []).map((c) => [c.id, c]));
    const optimistic = { ...server, categories: next.cats.map((id) => catById.get(id)),
      channels: next.chans.map((x) => { const { categoryId, ...c } = byId.get(x.id); return x.categoryId ? { ...c, categoryId: x.categoryId } : c; }) };
    setServers((p) => p.map((x) => (x.id === server.id ? optimistic : x)));
    try { const { server: sv } = await saveLayout(api, server.id, next); setServers((p) => p.map((x) => (x.id === sv.id ? sv : x))); }
    catch (e) { setServers((p) => p.map((x) => (x.id === before.id ? before : x))); showToast(e.message, 'error'); }
  };
  const endDrag = () => { dragRef.current = null; setMark(null); setDragging(false); };
  const startDrag = (kind, id, e) => { dragRef.current = { kind, id }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', id); setTimeout(() => dragRef.current && setDragging(true), 0); };
  const halfOf = (e) => { const r = e.currentTarget.getBoundingClientRect(); return e.clientY - r.top < r.height / 2 ? 'before' : 'after'; };
  // The thing after `id` in the layout, when it is in the same group, else null (= end of the group)
  const nextInGroup = (lay, id) => { const i = lay.chans.findIndex((c) => c.id === id), me2 = lay.chans[i], nx = lay.chans[i + 1]; return nx && (nx.categoryId || null) === (me2.categoryId || null) ? nx.id : null; };
  const chanDnd = (c, isOwner) => !isOwner ? {} : {
    draggable: true,
    onDragStart: (e) => startDrag('chan', c.id, e),
    onDragEnd: endDrag,
    onDragOver: (e) => { if (dragRef.current?.kind !== 'chan') return; e.preventDefault(); const pos = halfOf(e); setMark((m) => (m && m.id === c.id && m.pos === pos ? m : { kind: 'chan', id: c.id, pos })); },
    onDrop: (e) => {
      const d = dragRef.current; if (d?.kind !== 'chan') return;
      e.preventDefault();
      const lay = layoutOf(server), cat = lay.chans.find((x) => x.id === c.id).categoryId, pos = halfOf(e);
      endDrag();
      applyLayout(moveChannel(lay, d.id, cat, pos === 'before' ? c.id : nextInGroup(lay, c.id) === d.id ? null : nextInGroup(lay, c.id)));
    },
  };
  // headers accept channels (drop = top of that group) and, for categories, other categories
  const headDnd = (cat, isOwner) => !isOwner ? {} : {
    ...(cat ? { draggable: true, onDragStart: (e) => startDrag('cat', cat.id, e), onDragEnd: endDrag } : {}),
    onDragOver: (e) => {
      const d = dragRef.current; if (!d) return;
      if (d.kind === 'cat' && !cat) return;
      e.preventDefault();
      const pos = d.kind === 'cat' ? halfOf(e) : 'into', id = cat ? cat.id : '_loose';
      setMark((m) => (m && m.id === id && m.pos === pos ? m : { kind: 'cat', id, pos }));
    },
    onDrop: (e) => {
      const d = dragRef.current; if (!d) return;
      e.preventDefault();
      const lay = layoutOf(server), catId = cat ? cat.id : null;
      if (d.kind === 'chan') {
        const first = lay.chans.find((x) => (x.categoryId || null) === catId && x.id !== d.id);
        endDrag(); applyLayout(moveChannel(lay, d.id, catId, first ? first.id : null));
      } else {
        const pos = halfOf(e), at = lay.cats.indexOf(cat.id);
        endDrag(); applyLayout(moveCategory(lay, d.id, pos === 'before' ? cat.id : lay.cats[at + 1] === d.id ? null : lay.cats[at + 1] || null));
      }
    },
  };
  const markClass = (kind, id) => (mark && mark.kind === kind && mark.id === id ? ' drop-' + mark.pos : '');

  // If the channel you are in was deleted (by the owner, on any device), move to the first one left
  useEffect(() => {
    if (view?.kind === 'server' && server && !channel) {
      const first = server.channels[0];
      if (first) setView({ kind: 'server', serverId: server.id, channelId: first.id });
    }
  }, [server, channel]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleMembersPane = () => { const next = !membersHidden; setMembersHidden(next); try { localStorage.setItem('aduna.members', next ? 'off' : 'on'); } catch { /* storage blocked: it just resets next time */ } };
  const membersToggle = (
    <>
      <button className="icon-btn members-toggle" title="Members" aria-label="Show members" onClick={() => setMembersOpen((o) => !o)}><Icon name="users" size={18} /></button>
      <button className={'icon-btn members-collapse' + (membersHidden ? '' : ' on')} title={membersHidden ? 'Show member list' : 'Hide member list'} aria-label={membersHidden ? 'Show member list' : 'Hide member list'} aria-pressed={!membersHidden} onClick={toggleMembersPane}><Icon name="users" size={18} /></button>
    </>
  );

  if (!view) return <BootSplash />;

  const boosters = server ? Object.fromEntries((server.boost?.boosters || []).filter((b) => b.endsAt > Date.now()).map((b) => [b.userId, b.level])) : {}; // who has a boost running here: shows the Booster tag in chat
  const roleColors = server ? Object.fromEntries(server.members.map((m) => [m.id, roleColorOf(server, m.id)]).filter(([, c]) => c)) : {};
  const groupKey = group ? groups.currentKey(group.id) : null; // the current epoch's key: files sent to the group are encrypted with it
  const memberRow = (u) => (
    <button key={u.id} className={'member' + (statusOf(u.id) === 'offline' ? ' off' : '')} onClick={() => { setMembersOpen(false); showUser(u.id); }} onContextMenu={(e) => userMenu(e, u.id)}>
      <Avatar user={users[u.id] || u} size={32} presence={statusOf(u.id)} />
      <span {...nameProps(users[u.id] || u, server && roleColorOf(server, u.id))}>{(users[u.id] || u).displayName}</span>
      <BadgeIcons user={users[u.id] || u} size={16} />
      {(users[u.id] || u).bot && <BotTag />}
      <ServerTagChip tag={(users[u.id] || u).serverTag} card />
      {boosters[u.id] && <BoosterTag level={boosters[u.id]} />}
      {server?.ownerId === u.id && <span className="owner" title="Server owner"><Icon name="crown" size={15} /></span>}{isCoOwner(server, u.id) && <span className="owner" title="Server co-owner"><Icon name="crown" size={15} /></span>}
    </button>
  );

  // Profile and voice: lives at the foot of the side list by default, or as a section of its own in any slot
  const userPanel = (
    <div className="user-panel" data-panel="profile" data-slot={placeOf('profile')}>
      <button className="me" onClick={() => setModal({ type: 'user', id: me.id })}>
        <Avatar user={me} size={34} presence={myPresence} />
        <div><div className="me-name">{me.displayName}<BadgeIcons user={me} size={16} /></div><div className="muted small">{STATUS_LABEL[myPresence]}</div></div>
      </button>
      {voice.state.channelId && (
        <>
          <button data-item="voice" className={'icon-btn vc-btn' + (voice.state.muted ? ' off' : '')} title={voice.state.muted ? 'Unmute' : 'Mute'} aria-label={voice.state.muted ? 'Unmute' : 'Mute'} aria-pressed={voice.state.muted} onClick={voice.actions.toggleMute}><Icon name={voice.state.muted ? 'micoff' : 'mic'} size={18} /></button>
          <button data-item="voice" className={'icon-btn vc-btn' + (voice.state.deafened ? ' off' : '')} title={voice.state.deafened ? 'Undeafen' : 'Deafen'} aria-label={voice.state.deafened ? 'Undeafen' : 'Deafen'} aria-pressed={voice.state.deafened} onClick={voice.actions.toggleDeafen}><Icon name={voice.state.deafened ? 'headphonesoff' : 'headphones'} size={18} /></button>
        </>
      )}
      <button className="credit-chip" data-item="credits" title={tr('shopTab')} onClick={() => { setView({ kind: 'dm', userId: null, shop: true }); setShowList(false); setMembersOpen(false); }}><Icon name="coin" size={16} />{balance !== null ? balance.toLocaleString() : ''}</button>
      <button className="icon-btn" data-item="emoji" title={tr('customEmoji')} onClick={openManager}><Icon name="smile" size={18} /></button>
      <button className="icon-btn panel-jump" title="Jump to…" aria-label="Jump to a channel, person or setting" onClick={() => window.dispatchEvent(new Event('aduna:palette'))}><Icon name="search" size={18} /></button>
      <button className="icon-btn" data-item="settings" title={tr('settings')} onClick={() => setModal({ type: 'edit' })}><Icon name="gear" size={18} /></button>
    </div>
  );

  return (
    <InviteContext.Provider value={inviteCtx}>
    <div className={'app' + (showList && view.kind === 'dm' ? ' dm-list' : '')} data-ui="app" style={me?.accentColor ? { '--me-nc': me.accentColor } : undefined}>
      {/* server bar (top) */}
      <nav className="rail" data-ui="server-bar" data-panel="rail" data-slot={placeOf('rail')}>
        <button data-item="dms" className={'rail-btn dm-home' + (view.kind === 'dm' ? ' on' : '')} title={tr('dms')} onClick={() => { setView({ kind: 'dm', userId: view.kind === 'dm' ? view.userId : null, groupId: view.kind === 'dm' ? view.groupId : undefined, explore: view.kind === 'dm' && !!view.explore, shop: view.kind === 'dm' && !!view.shop, quests: view.kind === 'dm' && !!view.quests }); setShowList(true); setMembersOpen(false); }}>
          <span className="dm-home-mark" aria-hidden="true" />{dmUnread + fr.incoming.length > 0 && <span className="badge">{dmUnread + fr.incoming.length}</span>}
        </button>
        <div className="rail-sep" />
        <ServerRail key={me?.id} userId={me?.id} remote={me?.railLayout} servers={servers} activeId={server?.id} fmt={fmtN}
          stats={(s) => ({ unread: totalUnreadFor(s), mentions: totalMentionsFor(s) })}
          renderServer={(s, dnd) => (
            <button key={s.id} {...dnd} className={'rail-btn' + (s.iconImage ? ' has-icon' : '') + (boostLevelNow(s) > 0 ? ' boosted-ring' : '') + (server?.id === s.id ? ' on' : '') + (np.muteActive(notePrefs[s.id]?.mute, Date.now()) ? ' muted' : '')} title={s.name + (np.muteActive(notePrefs[s.id]?.mute, Date.now()) ? ' (muted)' : '')} onClick={() => openServer(s)}>
              <ServerIcon server={s} fill />
              {totalUnreadFor(s) > 0 && <span className="badge">{fmtN(totalUnreadFor(s))}</span>}
              {totalMentionsFor(s) > 0 && <span className="badge at" title={totalMentionsFor(s) + ' mention' + (totalMentionsFor(s) > 1 ? 's' : '')}>@{fmtN(totalMentionsFor(s))}</span>}
            </button>
          )}>
          <button data-item="add" className="rail-btn add" title="Create or join a server" onClick={() => setModal({ type: 'server' })}><Icon name="plus" size={22} /></button>
          <button data-item="search" className="rail-btn add rail-jump" title="Jump to…" data-kbd="Ctrl+K" aria-label="Jump to a channel, person or setting" onClick={() => window.dispatchEvent(new Event('aduna:palette'))}><Icon name="search" size={20} /></button>
        </ServerRail>
        <RailUpdateChip />
      </nav>

      {/* the phone's bottom bar is the Shortcuts section now (QuickPanel, placed at the bottom on a phone by default), so there is no tab bar of its own */}

      <div data-ui="body" className={'body' + (call.call.phase !== 'idle' || inGroupCall(gcall.gcall) ? ' in-call' : '') + (showList ? ' list-open' : '')}>
      {/* sidebar */}
      <aside className="side" data-ui="sidebar" data-panel="side" data-slot={placeOf('side')}>
        {server ? (
          <>
            {/* an animated banner (server.bannerAnim) plays while the pointer is over the header: the hover rule in 11-server-settings.css swaps in --banner-anim */}
            <button className={'side-head' + (server.bannerImage ? ' has-banner' : '') + (server.bannerImage && server.bannerAnim ? ' anim-banner' : '')} onClick={() => setMenu((m) => !m)}
              style={server.bannerImage ? { backgroundImage: `url("${imageUrl(server.bannerImage)}")`, ...(server.bannerAnim ? { '--banner-anim': `url("${imageUrl(server.bannerAnim)}")` } : null) } : undefined}>
              <span className="side-name">{server.iconImage && <ServerIcon server={server} size={24} />}<span className="side-title">{server.name}</span>{boostLevelNow(server) > 0 && <BoostedTag level={boostLevelNow(server)} />}</span>
              <Icon name={menu ? 'close' : 'chevron'} size={16} />
            </button>
            {menu && (
              <PopMenu onClose={() => setMenu(false)}>
                <button onClick={() => { setMenu(false); setModal({ type: 'invite' }); }}>Invite people</button>
                <button onClick={() => { setMenu(false); setModal({ type: 'boost' }); }}>Boost server</button>
                <div className="menu-sep" role="separator" />
                <div className="menu-label">Notifications</div>
                {np.muteActive(notePrefs[server.id]?.mute, Date.now())
                  ? <button onClick={() => { setMenu(false); const { mute, ...rest } = notePrefs[server.id]; saveNotes(server.id, rest); }}>Unmute server</button>
                  : <button onClick={() => { setMenu(false); setModal({ type: 'notes' }); }}>Mute server…</button>}
                <button onClick={() => { setMenu(false); setModal({ type: 'notes' }); }}>Notification settings</button>
                <button onClick={() => { setMenu(false); markServerRead(server); }}>Mark all as read</button>
                <div className="menu-sep" role="separator" />
                {onbOn && <button onClick={() => { setMenu(false); openOnboarding(); }}>Server questions</button>}
                {canManageAny(server, me.id) && <button onClick={() => { setMenu(false); setModal({ type: 'serverSettings' }); }}>Server settings</button>}
                <button className="danger-text" onClick={() => { setMenu(false); leaveServer(); }}>Leave server</button>
              </PopMenu>
            )}
            <div className="side-list">
              {(() => {
                const isOwner = can(server, me.id, 'manageChannels'); // may arrange channels
                const cats = server.categories || [];
                const catIds = new Set(cats.map((c) => c.id));
                const loose = server.channels.filter((c) => !c.categoryId || !catIds.has(c.categoryId));
                const row = (c) => (
                  <React.Fragment key={c.id}>
                    <button className={'chan' + (c.id === view.channelId && !loungeOpen && !eventsOpen ? ' on' : '') + (unread['c:' + c.id] || mentions['c:' + c.id] ? ' unread' : '') + (np.effective(notePrefs[server.id], c.id, Date.now()).muted ? ' muted' : '') + markClass('chan', c.id)} onClick={() => openChannel(c)} onContextMenu={(e) => channelMenu(e, c)} title={np.effective(notePrefs[server.id], c.id, Date.now()).muted ? 'Muted \u00b7 right-click for notification settings' : undefined} {...chanDnd(c, isOwner)}>
                      <span className={'hash' + (c.emoji ? ' emo' : '')}>{c.emoji ? <UEmoji e={c.emoji} /> : CHANNEL_ICON[c.type] ? <Icon name={CHANNEL_ICON[c.type]} size={18} /> : '#'}</span>{c.name}{mentions['c:' + c.id] > 0 && <span className="badge inline at" title="You were mentioned">@{fmtN(mentions['c:' + c.id])}</span>}{unread['c:' + c.id] > 0 && <span className="unread-dot" title={`${fmtN(unread['c:' + c.id])} unread`} aria-label={`${fmtN(unread['c:' + c.id])} unread`} />}
                    </button>
                    {c.type === 'voice' && (voice.members[c.id] || []).map((id) => users[id] && (
                      <div key={id} className="voice-member"><Avatar user={users[id]} size={20} /><span>{users[id].displayName}</span>{id === me.id && voice.state.channelId === c.id && voice.state.muted && <Icon name="micoff" size={13} />}</div>
                    ))}
                  </React.Fragment>
                );
                return (
                  <>
                    {loungeVisible && (
                      <button data-item="lounge" className={'chan lounge-tab' + (loungeOpen ? ' on' : '')} onClick={openLounge}>
                        <span className="hash"><Icon name={LOUNGE_ICON} size={18} /></span>Lounge{!server.lounge?.enabled && <span className="lg-tag" title="Only people who manage the server can see it">Hidden</span>}
                      </button>
                    )}
                    <button data-item="events" className={'chan events-tab' + (eventsOpen ? ' on' : '')} onClick={openEvents}>
                      <span className="hash"><Icon name="calendar" size={18} /></span>Events
                      {upcomingCount(server, Date.now()) > 0 && <span className={'ev-pill' + (liveNow(server, Date.now()) ? ' live' : '')} title={liveNow(server, Date.now()) ? 'An event is happening now' : 'Upcoming events'}>{liveNow(server, Date.now()) ? 'Live' : upcomingCount(server, Date.now())}</span>}
                    </button>
                    {(loose.length > 0 || cats.length === 0 || (isOwner && dragging)) && (
                      <div className={'cat-head' + markClass('cat', '_loose')} {...headDnd(null, isOwner)}><span className="cat-name static">Channels</span>
                        {isOwner && <button className="icon-btn cat-add" title="Create channel" aria-label="Create channel" onClick={() => setModal({ type: 'channel' })}><Icon name="plus" size={16} /></button>}
                      </div>
                    )}
                    {loose.map(row)}
                    {cats.map((cat) => {
                      const folded = !!collapsed[cat.id];
                      const items = server.channels.filter((c) => c.categoryId === cat.id);
                      if (!items.length && !isOwner) return null; // every channel in it is hidden from this member
                      const shown = folded ? items.filter((c) => c.id === view.channelId || unread['c:' + c.id]) : items; // a folded category still shows where you are and what is unread
                      return (
                        <div key={cat.id} className="cat">
                          <div className={'cat-head' + markClass('cat', cat.id)} onContextMenu={(e) => categoryMenu(e, cat)} {...headDnd(cat, isOwner)}>
                            <button className={'cat-name' + (folded ? ' folded' : '')} aria-expanded={!folded} onClick={() => setCollapsed((p) => ({ ...p, [cat.id]: !p[cat.id] }))}>
                              <Icon name="chevron" size={12} /><span>{cat.name}</span>
                            </button>
                            {isOwner && <button className="icon-btn cat-add" title={`Create channel in ${cat.name}`} aria-label={`Create channel in ${cat.name}`} onClick={() => setModal({ type: 'channel', categoryId: cat.id })}><Icon name="plus" size={16} /></button>}
                          </div>
                          {shown.map(row)}
                        </div>
                      );
                    })}
                    {isOwner && <button data-item="addcat" className="add-cat" onClick={() => setModal({ type: 'category' })}><Icon name="plus" size={15} /><span>Add category</span></button>}
                  </>
                );
              })()}
            </div>
          </>
        ) : (
          <>
            <div className="side-head static">{tr('dms')}
              <button className="icon-btn" title="New group" aria-label="New group chat" onClick={() => setModal({ type: 'newGroup' })}><Icon name="users" size={17} /></button>
              <button className="icon-btn" title={tr('newMessage')} onClick={() => setModal({ type: 'dm' })}><Icon name="plus" size={17} /></button>
            </div>
            <div className="side-list">
              <button data-item="explorer" className={'chan' + (view.explore ? ' on' : '')} onClick={() => { setView({ kind: 'dm', userId: null, explore: true }); setShowList(false); }}>
                <span className="hash"><Icon name="globe" size={18} /></span>{tr('serverExplorer')}
              </button>
              <button data-item="shop" className={'chan' + (view.shop ? ' on' : '')} onClick={() => { setView({ kind: 'dm', userId: null, shop: true }); setShowList(false); }}>
                <span className="hash"><Icon name="bag" size={18} /></span>{tr('shopTab')}{balance !== null && <span className="credit-count">{balance.toLocaleString()}</span>}
              </button>
              {hasFeature(me, 'social-posts') && (
                <button data-item="posts" className={'chan' + (view.posts ? ' on' : '')} onClick={() => location.assign('/posts')}>
                  <span className="hash"><Icon name="camera" size={18} /></span>Posts<BetaTag />
                </button>
              )}
              <button data-item="quests" className={'chan' + (view.quests ? ' on' : '')} onClick={() => { setView({ kind: 'dm', userId: null, quests: true }); setShowList(false); }}>
                <span className="hash"><Icon name="flag" size={18} /></span>{tr('questsTab')}
              </button>
              <button data-item="friends" className={'chan' + (!view.userId && !view.groupId && !view.explore && !view.shop && !view.quests && !view.posts ? ' on' : '')} onClick={() => { setView({ kind: 'dm', userId: null }); setShowList(false); }}>
                <span className="hash"><Icon name="users" size={18} /></span>{tr('friends')}{fr.incoming.length > 0 && <span className="badge inline">{fr.incoming.length}</span>}
              </button>
              <div className="side-label">{tr('lblDMs')}</div>
              {convos.length === 0 && groups.list.length === 0 && <div className="pad"><p className="muted">{tr('noConvos')}</p>{(view.userId || view.groupId || view.explore || view.shop || view.quests || view.posts) && <button className="btn" onClick={() => { setView({ kind: 'dm', userId: null }); setShowList(false); }}>{tr('friends')}</button>}</div>}
              {groups.list.map((g) => (
                <div key={g.id} className="chan-wrap">
                <button className={'chan dm group-row' + (g.id === view.groupId ? ' on' : '') + (unread['g:' + g.id] ? ' unread' : '')} onClick={() => openGroup(g.id)}>
                  <GroupIcon group={g} size={32} />
                  <span className="grow">{groups.titleFor(g.id)}{g.call && <span className="gc-live" title="A call is running" aria-label="A call is running"><Icon name="phone" size={12} /></span>}</span>
                  {!g.canRead && <span className="muted small" title="Waiting for the group's keys to be refreshed"><Icon name="lock" size={13} /></span>}
                  {g.id !== view.groupId && hasDraft('g:' + g.id) && <span className="muted small" title="You have an unsent message here">Draft</span>}
                  {unread['g:' + g.id] > 0 && <span className="badge inline">{unread['g:' + g.id]}</span>}
                </button>
                <button className="dm-close" title="Leave group" aria-label={'Leave group ' + groups.titleFor(g.id)} onClick={() => leaveGroupRow(g)}><Icon name="close" size={14} /></button>
                </div>
              ))}
              {convos.map((id) => users[id] && (
                <div key={id} className="chan-wrap">
                <button className={'chan dm' + (id === view.userId ? ' on' : '')} onClick={() => { setView({ kind: 'dm', userId: id }); setShowList(false); }}>
                  <Avatar user={users[id]} size={32} presence={statusOf(id)} />
                  <span className="grow">{users[id].displayName}<BadgeIcons user={users[id]} size={16} /></span>
                  {id !== view.userId && hasDraft('d:' + id) && <span className="muted small" title="You have an unsent message here">Draft</span>}
                  {unread['d:' + id] > 0 && <span className="badge inline">{unread['d:' + id]}</span>}
                </button>
                <button className="dm-close" title="Close conversation" aria-label={'Close conversation with ' + users[id].displayName} onClick={() => hideDm(id)}><Icon name="close" size={14} /></button>
                </div>
              ))}
            </div>
          </>
        )}
        <div className="side-docks">
        <CallDock call={call.call} actions={call.actions} users={users} onOpen={goToCall} />
        <GroupCallDock gcall={gcall.gcall} actions={gcall.actions} titleFor={groups.titleFor} onOpen={openGroup} />
        <FirstRun me={me} serverCount={servers.length} friendCount={fr.friends.length + fr.outgoing.length}
          onHello={() => {
            const s = servers.find((x) => x.channels.some((c) => c.name === 'general')) || servers[0];
            if (!s) return;
            const c = s.channels.find((x) => x.name === 'general') || s.channels.find((x) => !x.type || x.type === 'text') || s.channels[0];
            lastChan.current[s.id] = c?.id; setView({ kind: 'server', serverId: s.id, channelId: c?.id }); setShowList(false); setMembersOpen(false);
          }}
          onFriend={() => { setView({ kind: 'dm', userId: null }); setShowList(false); setMembersOpen(false); }}
          onServer={() => setModal({ type: 'server' })} />
        <div data-item="voice" style={{ display: 'contents' }}><VoiceDock voice={voice} servers={servers} onOpen={(sv, ch) => { setView({ kind: 'server', serverId: sv.id, channelId: ch.id }); setShowList(false); }} /></div>
        <div data-item="storage" style={{ display: 'contents' }}><StorageDock storage={storage} setStorage={setStorage} /></div>
        </div>
        {placeOf('profile') === 'dock' && userPanel}
      </aside>
      {/* profile and voice as a section of its own (Settings > Appearance > Layout): a direct child of the body so it joins the layout grid */}
      {layoutScreen && ['top', 'left', 'right', 'bottom'].includes(placeOf('profile')) && userPanel}

      {/* main: the page itself. .main-cell takes no space of its own until a custom layout is on (panels.css), then it is the middle cell */}
      <div className="main-cell">
      {server && loungeOpen && (
        <LoungePage key={server.id} server={server} users={users} presence={presence} voiceMembers={voice.members} canManage={can(server, me.id, 'manageServer')}
          onBack={() => setShowList(true)} headerExtra={membersToggle} onChannel={openChannel}
          onChange={(sv) => setServers((p) => p.map((x) => (x.id === sv.id ? sv : x)))} />
      )}
      {server && eventsOpen && !loungeOpen && (
        <EventsPage key={server.id} server={server} users={users} me={me} voice={voice} canManage={can(server, me.id, 'manageServer')}
          onBack={() => setShowList(true)} headerExtra={membersToggle}
          onChange={(sv) => setServers((p) => p.map((x) => (x.id === sv.id ? sv : x)))}
          onJoin={(ch) => joinEventVoice(server, ch)} />
      )}
      {server && !loungeOpen && !eventsOpen && channel?.type === 'voice' && (
        <VoicePanel channel={channel} server={server} voice={voice} users={users} me={me} presence={presence} onBack={() => setShowList(true)} headerExtra={membersToggle} />
      )}
      {server && !loungeOpen && !eventsOpen && channel?.type === 'rules' && (
        <RulesView server={server} channel={channel} isOwner={can(server, me.id, 'manageChannels')} onBack={() => setShowList(true)} headerExtra={membersToggle}
          onChange={(sv) => setServers((p) => p.map((x) => (x.id === sv.id ? sv : x)))} />
      )}
      {server && !loungeOpen && !eventsOpen && channel?.type === 'todo' && (
        <TodoView server={server} channel={channel} me={me} users={users} onBack={() => setShowList(true)} headerExtra={membersToggle}
          onChange={(sv) => setServers((p) => p.map((x) => (x.id === sv.id ? sv : x)))} />
      )}
      {server && !loungeOpen && !eventsOpen && channel?.type === 'goals' && (
        <GoalsView server={server} channel={channel} canEdit={can(server, me.id, 'manageServer')} onBack={() => setShowList(true)} headerExtra={membersToggle}
          onChange={(sv) => setServers((p) => p.map((x) => (x.id === sv.id ? sv : x)))} />
      )}
      {server && !loungeOpen && !eventsOpen && channel && !['voice', 'rules', 'todo', 'goals'].includes(channel.type) && (
        <Chat {...historyProps('c:' + channel.id)} title={channel.name} draftKey={'c:' + channel.id} loading={!loadedKeys['c:' + channel.id]} unreadCount={unread['c:' + channel.id] || 0} unreadExact={unreadCountsAll(server, channel)} onBack={() => setShowList(true)} messages={messages} users={users} me={me} presence={presence}
          onSend={send} onPoll={(!channel.type || channel.type === 'text' || channel.type === 'announcements') && channelPerms(server, channel, me.id).has('createPolls') ? sendPoll : undefined} onVote={votePoll} onClosePoll={closePoll}
          onWheel={(!channel.type || channel.type === 'text' || channel.type === 'announcements') && channelPerms(server, channel, me.id).has('createPolls') ? sendWheel : undefined}
          wordle={{ scopes: [{ id: 'global', label: 'Aduna daily' }, { id: server.id, label: server.name }] }}
          onReact={react} onEdit={editMsg} onDelete={deleteMsg} canModerate={can(server, me.id, 'manageMessages')} canPin={can(server, me.id, 'manageMessages')} onPin={pinMsg} pinsFor={channel.id}
          bell={{ muted: np.effective(notePrefs[server.id], channel.id, Date.now()).muted, onClick: () => setModal({ type: 'notes', channelId: channel.id }) }} roleColors={roleColors} boosters={boosters} onTyping={onTyping} typingNames={typingNames} onUser={showUser} onUserMenu={userMenu}
          files={{ scope: { kind: 'channel', target: channel.id }, dm: null, attach: channelPerms(server, channel, me.id).has('attachFiles'), voice: channelPerms(server, channel, me.id).has('sendVoiceMessages') }} gifEnabled={gifEnabled && channelPerms(server, channel, me.id).has('sendGifs')}
          mentionables={channelPerms(server, channel, me.id).has('mentionMembers') ? server.members : undefined} canEveryone={channelPerms(server, channel, me.id).has('mentionEveryone') && channel.type !== 'announcements'}
          botCommands={!channel.type || channel.type === 'text' ? commandsFor(server, channel) : undefined}
          channels={server.channels} onChannel={(id) => { const c = server.channels.find((x) => x.id === id); if (c) openChannel(c); }}
          placeholder={channel.type === 'announcements' ? `Announce to everyone in ${server.name}` : `Message #${channel.name}`}
          notice={channel.type === 'announcements' ? <><Icon name="megaphone" size={14} className="inline-icon" /> Everyone in this server is notified when the owner posts here.</> : null}
          readOnly={channel.type === 'announcements' && !can(server, me.id, 'postAnnouncements') ? 'You do not have permission to post in this channel.' : null}
          subtitle={channel.emoji ? <UEmoji e={channel.emoji} /> : CHANNEL_ICON[channel.type] ? <Icon name={CHANNEL_ICON[channel.type]} size={20} /> : '#'}
          headerExtra={membersToggle} />
      )}
      {dmUser && (
        <Chat {...historyProps('d:' + dmUser.id)} title={dmUser.displayName} draftKey={'d:' + dmUser.id} loading={!loadedKeys['d:' + dmUser.id]} unreadCount={unread['d:' + dmUser.id] || 0} unreadExact subtitle="@" onBack={() => setShowList(true)} messages={messages} users={users} me={me} presence={presence}
          onSend={send} onReact={react} onEdit={editMsg} onDelete={deleteMsg} canModerate={false} onTyping={onTyping} typingNames={typingNames} onUser={showUser} onUserMenu={userMenu}
          wordle={{ scopes: [{ id: 'global', label: 'Aduna daily' }] }}
          files={{ scope: relationOf(dmUser.id) === 'friend' || me.creator || dmUser.creator ? { kind: 'dm', target: dmUser.id, privKey, theirPublic: dmUser.publicKey } : null, dm: { privKey, theirPublic: dmUser.publicKey } }} gifEnabled={gifEnabled}
          placeholder={`Message @${dmUser.displayName}`} mentionables={[me, dmUser]}
          bell={{ muted: mutedIds.has(dmUser.id), title: 'Mute messages from this person', mutedTitle: 'Unmute messages (muted)', onClick: () => toggleMute(dmUser) }}
          readOnly={blockedIds.has(dmUser.id) ? <>You blocked {dmUser.displayName}. <button className="link-btn" onClick={() => unblockUser(dmUser)}>Unblock</button> to message them again.</> : null}
          stage={stageHere ? <CallStage call={call.call} actions={call.actions} users={users} me={me} /> : null}
          headerExtra={<>
            <button className="icon-btn" title="Voice call" disabled={relationOf(dmUser.id) !== 'friend' || call.call.phase !== 'idle' || inGroupCall(gcall.gcall)} onClick={() => call.actions.startCall(dmUser.id, false)}><Icon name="phone" size={18} /></button>
            <button className="icon-btn" title="Video call" disabled={relationOf(dmUser.id) !== 'friend' || call.call.phase !== 'idle' || inGroupCall(gcall.gcall)} onClick={() => call.actions.startCall(dmUser.id, true)}><Icon name="video" size={18} /></button>
            <button className="btn small-btn enc-chip" title="End-to-end encrypted" onClick={() => setModal({ type: 'safety' })}><Icon name="lock" size={14} className="inline-icon" /><span className="hide-sm"> End-to-end encrypted</span></button>
          </>}
          notice={<><Icon name="lock" size={14} className="inline-icon" /> Messages here are end-to-end encrypted. Only you and <b>{dmUser.displayName}</b> can read them.{relationOf(dmUser.id) !== 'friend' && !me.creator && !dmUser.creator && <><br />You aren’t friends with {dmUser.displayName}, so you can’t send new messages until you are.</>}</>} />
      )}
      {group && (
        <Chat {...historyProps('g:' + group.id)} title={groups.titleFor(group.id)} draftKey={'g:' + group.id} loading={!loadedKeys['g:' + group.id]} unreadCount={unread['g:' + group.id] || 0} unreadExact subtitle={<GroupIcon group={group} size={22} />} onBack={() => setShowList(true)} messages={messages} users={users} me={me} presence={presence}
          onSend={send} onReact={react} onEdit={editMsg} onDelete={deleteMsg} canModerate={false} onTyping={onTyping} typingNames={typingNames} onUser={showUser} onUserMenu={userMenu}
          files={{ scope: groupKey ? { kind: 'group', target: group.id, key: groupKey, epoch: group.epoch } : null, dm: { group: { keyFor: groups.keyFor(group.id) } } }} gifEnabled={gifEnabled}
          placeholder={`Message ${groups.titleFor(group.id)}`} mentionables={group.members}
          stage={<>
            {gStageHere && <GroupCallStage gcall={gcall.gcall} actions={gcall.actions} users={users} me={me} titleFor={groups.titleFor} />}
            <GroupCallBanner group={group} gcall={gcall.gcall} actions={gcall.actions} users={users} />
          </>}
          headerExtra={<>
            <button className="icon-btn" title="Voice call" aria-label="Voice call" disabled={call.call.phase !== 'idle' || inGroupCall(gcall.gcall)} onClick={() => gcall.actions.join(group.id, false)}><Icon name="phone" size={18} /></button>
            <button className="icon-btn" title="Video call" aria-label="Video call" disabled={call.call.phase !== 'idle' || inGroupCall(gcall.gcall)} onClick={() => gcall.actions.join(group.id, true)}><Icon name="video" size={18} /></button>
            <button className="icon-btn" title="Group info" aria-label="Group info" onClick={() => setModal({ type: 'groupInfo', id: group.id })}><Icon name="users" size={18} /></button>
          </>}
          readOnly={group.canRead ? null : 'You cannot send messages here until the group’s keys are refreshed.'}
          notice={group.canRead
            ? <><Icon name="lock" size={14} className="inline-icon" /> Messages here are end-to-end encrypted. Only the {group.members.length} people in this group can read them.</>
            : <><Icon name="alert" size={14} className="inline-icon" /> You cannot read new messages in this group on this device yet. Another member’s Aduna will refresh its keys when they are online. <button className="link-btn" onClick={() => refreshKeys(group.id)}>Refresh keys now</button></>} />
      )}
      {view.kind === 'dm' && !dmUser && view.explore && <Explorer key={view.exploreTab || 'servers'} startTab={view.exploreTab} onBack={() => setShowList(true)} servers={servers} me={me} onServerUpdate={(sv) => { setServers((p) => p.map((x) => (x.id === sv.id ? sv : x))); addUsers(sv.members); }} />}
      {view.kind === 'dm' && !dmUser && (view.shop || view.quests) && <Credits page={view.shop ? 'shop' : 'quests'} storage={storage} onBack={() => setShowList(true)} rev={creditsRev} justPaid={justPaid} creator={!!me.creator} me={me} servers={servers} artistId={view.shop ? view.shopArtist || null : null} onAllItems={() => setView({ kind: 'dm', userId: null, shop: true })} />}
      {view.kind === 'dm' && !dmUser && view.posts && hasFeature(me, 'social-posts') && <Posts key={view.postId || view.profileId || 'feed'} onBack={() => setShowList(true)} servers={servers} me={me} start={view.postId ? { postId: view.postId } : view.profileId ? { profileId: view.profileId } : null} onUser={showUser} onAnalytics={() => location.assign('/posts/analytics')} onShop={() => { setView({ kind: 'dm', userId: null, shop: true }); setShowList(false); }} />}
      {view.kind === 'dm' && !dmUser && !group && !view.explore && !view.shop && !view.quests && !(view.posts && hasFeature(me, 'social-posts')) && (
        <Friends onBack={() => setShowList(true)} fr={fr} statusOf={statusOf} onMessage={openDm} onUser={showUser} onUserMenu={userMenu} onRequest={requestFriend} onAccept={acceptFriend} onRemove={removeFriend} blocked={social.blocked} onUnblock={unblockUser} servers={servers} me={me} users={users} voiceMembers={voice.members} onJoinVoice={(sid, cid) => { const sv = servers.find((x) => x.id === sid); const ch = sv?.channels.find((c) => c.id === cid); if (sv && ch) joinEventVoice(sv, ch); }} onSettings={() => setModal({ type: 'edit', tab: 'activity' })} onExplore={() => { setView({ kind: 'dm', userId: null, explore: true }); setShowList(false); }} />
      )}
      </div>

      {/* members */}
      {server && (
        <>
        {membersOpen && <div className="drawer-backdrop" onClick={() => setMembersOpen(false)} />}
        <aside data-ui="members" data-panel="members" data-slot={placeOf('members')} className={'members' + (membersOpen ? ' open' : '') + (membersHidden ? ' collapsed' : '')} aria-label="Members">
          <div className="member-search" data-item="search">
            <Icon name="search" size={15} />
            <input type="search" value={memberQ} onChange={(e) => setMemberQ(e.target.value)} placeholder="Search members" aria-label="Search members" maxLength={40} />
          </div>
          {!loaded && <ListSkeleton rows={6} avatar={32} label="Loading members" />}
          {loaded && memberView.groups.map((g) => (
            <React.Fragment key={g.key}>
              <div className="side-label member-group" data-item="headings">{g.color && <span className="role-dot" style={{ background: g.color }} />}{g.label} · {g.items.length}</div>
              {g.items.map(memberRow)}
            </React.Fragment>
          ))}
          {loaded && memberView.total === 0 && memberQ.trim() && <EmptyState icon="search" compact title="No members found">Nobody here matches “{memberQ.trim()}”.</EmptyState>}
        </aside>
        </>
      )}
      {/* shortcuts: a section that is off until it is placed in a slot (Settings > Appearance > Layout) */}
      {layoutScreen && ['top', 'left', 'right', 'bottom'].includes(placeOf('quick')) && (
        <QuickPanel slot={placeOf('quick')}
          active={{ servers: view.kind === 'server', dms: view.kind === 'dm' && !view.posts, posts: view.kind === 'dm' && !!view.posts }}
          badges={dmUnread + fr.incoming.length > 0 ? { dms: fmtN(dmUnread + fr.incoming.length) } : {}}
          onServers={() => { const s = server || servers[0]; if (s) openServer(s); else setModal({ type: 'server' }); }}
          onPosts={hasFeature(me, 'social-posts') ? () => location.assign('/posts') : undefined}
          onYou={() => setModal({ type: 'edit', tab: 'profile' })}
          onFriends={() => { setView({ kind: 'dm', userId: null }); setShowList(false); setMembersOpen(false); }}
          onExplore={() => { setView({ kind: 'dm', userId: null, explore: true }); setShowList(false); }}
          onShop={() => { setView({ kind: 'dm', userId: null, shop: true }); setShowList(false); setMembersOpen(false); }}
          onSettings={() => setModal({ type: 'edit' })}
          onQuests={() => { setView({ kind: 'dm', userId: null, quests: true }); setShowList(false); setMembersOpen(false); }}
          onDms={() => { setView({ kind: 'dm', userId: null }); setShowList(true); setMembersOpen(false); }}
          onEmoji={openManager}
          onProfile={() => setModal({ type: 'user', id: me.id })}
          onAddServer={() => setModal({ type: 'server' })} />
      )}
      {/* unread: every channel, group and message with something new; off until it is placed in a slot */}
      {layoutScreen && ['top', 'left', 'right', 'bottom'].includes(placeOf('unread')) && (() => {
        const items = [];
        for (const sv of servers) {
          for (const c of sv.channels) {
            const n = unread['c:' + c.id] || 0, m = mentions['c:' + c.id] || 0;
            if (n || m) items.push({ key: 'c:' + c.id, label: '#' + c.name, sub: sv.name, unread: n, mentions: m, onOpen: () => { lastChan.current[sv.id] = c.id; setView({ kind: 'server', serverId: sv.id, channelId: c.id }); setShowList(false); setMembersOpen(false); } });
          }
        }
        for (const g of groups.list) {
          const n = unread['g:' + g.id] || 0;
          if (n) items.push({ key: 'g:' + g.id, label: groups.titleFor(g.id), sub: '', unread: n, mentions: 0, onOpen: () => openGroup(g.id) });
        }
        for (const id of convos) {
          const n = unread['d:' + id] || 0;
          if (n && users[id]) items.push({ key: 'd:' + id, label: users[id].displayName, sub: '', unread: n, mentions: 0, onOpen: () => { setView({ kind: 'dm', userId: id }); setShowList(false); setMembersOpen(false); } });
        }
        return <UnreadPanel slot={placeOf('unread')} items={items} />;
      })()}
      <SectionOptions />
      <VoiceUI voice={voice} />
      {voice.state.channelId && !showList && (!(channel?.id === voice.state.channelId) || eventsOpen) && (() => {
        const sv = servers.find((x) => x.channels.some((c) => c.id === voice.state.channelId)); const ch = sv?.channels.find((c) => c.id === voice.state.channelId);
        return ch && <div className="voice-dock"><Icon name="speaker" size={16} /><button className="link-btn" onClick={() => { setView({ kind: 'server', serverId: sv.id, channelId: ch.id }); setShowList(false); }}>Voice connected · {ch.name}</button><button className="icon-btn" title={voice.state.muted ? 'Unmute' : 'Mute'} onClick={voice.actions.toggleMute}><Icon name={voice.state.muted ? 'micoff' : 'mic'} size={16} /></button><button className="icon-btn" title="Leave voice" onClick={voice.actions.leave}><Icon name="phone" size={16} /></button></div>;
      })()}
      {toast && <button className="toast" onClick={() => { const sv = servers.find((x) => x.id === toast.serverId); if (sv) { lastChan.current[sv.id] = toast.channelId; setView({ kind: 'server', serverId: sv.id, channelId: toast.channelId }); setShowList(false); } setToast(null); }}><Icon name="megaphone" size={18} /><span><b>{toast.title}</b><br />{toast.body}</span></button>}
      {evToast && (() => {
        const sv = servers.find((x) => x.id === evToast.serverId); const ch = sv?.channels.find((c) => c.id === evToast.channelId);
        return sv && (
          <div className="ev-toast" role="status" aria-live="polite">
            <span className="ev-toast-icon"><Icon name="calendar" size={20} /></span>
            <span className="ev-toast-text"><b>{evToast.title}</b>{evToast.text}</span>
            {ch
              ? <button className="btn primary" onClick={() => { setEvToast(null); joinEventVoice(sv, ch); }}>Join voice</button>
              : <button className="btn" onClick={() => { setEvToast(null); setView({ kind: 'server', serverId: sv.id, channelId: view.serverId === sv.id ? view.channelId : sv.channels[0]?.id, events: true }); setShowList(false); }}>View</button>}
            <button className="icon-btn" title="Dismiss" aria-label="Dismiss" onClick={() => setEvToast(null)}><Icon name="close" size={16} /></button>
          </div>
        );
      })()}
      <Tooltips />
      <NotifyPrompt />
      <CommandPalette servers={servers} users={users} convos={convos} meId={me.id}
        onChannel={(sv, c) => { lastChan.current[sv.id] = c.id; setView({ kind: 'server', serverId: sv.id, channelId: c.id }); setShowList(false); setMembersOpen(false); setModal(null); }}
        onDm={openDm} onSettings={(tab) => { const page = toolPageFor(tab); if (page) location.assign(page); else setModal({ type: 'edit', tab }); }} />
      <SavedLayer meId={me.id} />
      <UpdatePrompt />
      <SiteUpdateNotice />
      <ConnectionBar />
      <WhatsNewPopup />
      <RecapPopup me={me} />
      {gain && <div className="credit-gain" key={gain.key} aria-live="polite"><Icon name="coin" size={16} />+{gain.delta} credits</div>}
      <CallUI call={call.call} actions={call.actions} users={users} onOpen={goToCall} showStrip={!stageHere} />
      <GroupCallUI gcall={gcall.gcall} actions={gcall.actions} users={users} titleFor={groups.titleFor} onOpen={openGroup} showStrip={!gStageHere} />
      </div>

      {modal?.type === 'server' && <ServerModal onClose={() => setModal(null)} onDone={(s) => { setServers((p) => (p.some((x) => x.id === s.id) ? p : [...p, s])); addUsers(s.members); openServer(s); setModal(null); }} />}
      {modal?.type === 'channel' && server && <ChannelModal server={server} category={(server.categories || []).find((c) => c.id === modal.categoryId)} onClose={() => setModal(null)} onDone={(s) => { setServers((p) => p.map((x) => (x.id === s.id ? s : x))); setModal(null); }} />}
      {modal?.type === 'category' && server && <CategoryModal server={server} onClose={() => setModal(null)} onDone={(s) => { setServers((p) => p.map((x) => (x.id === s.id ? s : x))); setModal(null); }} />}
      {modal?.type === 'serverSettings' && server && canManageAny(server, me.id) && (
        <ServerSettings key={server.id} server={server} me={me} startTab={modal.tab} onClose={() => setModal(null)} onSaved={(sv) => setServers((p) => p.map((x) => (x.id === sv.id ? sv : x)))} />
      )}
      {modal?.type === 'channelSettings' && server && server.id === modal.serverId && server.channels.some((c) => c.id === modal.id) && (
        <ChannelSettings key={modal.id} server={server} channel={server.channels.find((c) => c.id === modal.id)} me={me} onClose={() => setModal(null)}
          onChange={(sv) => setServers((p) => p.map((x) => (x.id === sv.id ? sv : x)))} />
      )}
      {modal?.type === 'categorySettings' && server && server.id === modal.serverId && (server.categories || []).some((c) => c.id === modal.id) && (
        <CategorySettings key={modal.id} server={server} category={server.categories.find((c) => c.id === modal.id)} onClose={() => setModal(null)}
          onChange={(sv) => setServers((p) => p.map((x) => (x.id === sv.id ? sv : x)))} />
      )}
      {modal?.type === 'onboarding' && server && server.id === modal.serverId && server.onboarding?.enabled && (
        <OnboardingFlow key={server.id} server={server} state={modal.state} onClose={() => setModal(null)}
          onDone={(r) => { if (r.server) setServers((p) => p.map((x) => (x.id === r.server.id ? r.server : x))); setModal(null); }} />
      )}
      {modal?.type === 'notes' && server && <ServerNotifications server={server} prefs={notePrefs[server.id]} focusChannel={modal.channelId} onSave={(next) => saveNotes(server.id, next)} onMarkRead={() => markServerRead(server)} onClose={() => setModal(null)} />}
      {modal?.type === 'invite' && server && <InviteModal server={server} friends={fr.friends} isOwner={can(server, me.id, 'manageServer')} onSend={sendInvite} onClose={() => setModal(null)} />}
      {modal?.type === 'inviteLink' && <Modal title="Server invite" onClose={() => setModal(null)}><InviteCard code={modal.code} /></Modal>}
      {modal?.type === 'boost' && server && <BoostModal server={server} users={users} onBalance={(b) => { setBalance(b); setCreditsRev((n) => n + 1); }} onClose={() => setModal(null)} />}
      {modal?.type === 'dm' && <NewDmModal friends={fr.friends} onClose={() => setModal(null)} onPick={openDm} />}
      {modal?.type === 'newGroup' && <NewGroupModal friends={fr.friends} onClose={() => setModal(null)} onCreate={createGroup} />}
      {modal?.type === 'groupInfo' && groups.byId[modal.id] && (
        <GroupInfoModal key={modal.id} group={groups.byId[modal.id]} title={groups.titleFor(modal.id)} me={me} users={users} friends={fr.friends} statusOf={statusOf} onClose={() => setModal(null)}
          onRename={(name) => groups.rename(modal.id, name)} onAdd={(people) => groups.addMembers(modal.id, people)} onKick={(uid) => groups.kick(modal.id, uid)}
          onLeave={() => groups.leave(modal.id)} onDelete={() => groups.destroy(modal.id)} onUser={(id) => { setModal(null); showUser(id); }} />
      )}
      {modal?.type === 'safety' && dmUser && <SafetyModal me={me} other={dmUser} onClose={() => setModal(null)} />}
      {modal?.type === 'kick' && server && users[modal.id] && (
        <KickModal server={server} user={users[modal.id]} onClose={() => setModal(null)}
          onDone={(sv) => { if (sv) setServers((p) => p.map((x) => (x.id === sv.id ? sv : x))); setModal(null); }} />
      )}
      {modal?.type === 'user' && users[modal.id] && (
        <UserCard user={users[modal.id]} relation={relationOf(modal.id)} canMessage={!!me.creator} presence={statusOf(modal.id)} onClose={() => setModal(null)}
          onMessage={() => openDm(users[modal.id])} onEdit={() => setModal({ type: 'edit' })}
          onShop={() => { setModal(null); setView({ kind: 'dm', userId: null, shop: true, shopArtist: modal.id }); setShowList(false); }}
          onPosts={hasFeature(me, 'social-posts') ? () => location.assign('/posts/u/' + encodeURIComponent(modal.id)) : undefined}
          onAddFriend={() => requestFriend(users[modal.id].username).catch((e) => showToast(e.message, 'error'))} onAccept={() => acceptFriend(modal.id)} />
      )}
      {modal?.type === 'edit' && <SettingsScreen initialTab={modal.tab} storage={storage} me={me} onClose={() => setModal(null)} onSaved={(u) => { setMe((m) => ({ ...m, ...u })); addUsers([u]); }} onPrefs={(p) => setMe((m) => ({ ...m, notifPrefs: p }))} onLogout={logout} getSocketId={() => socketRef.current?.id} />}
      <DialogHost />
      <SitePreviewBar onEdit={() => location.assign(toolPageFor('developer'))} />
    </div>
    </InviteContext.Provider>
  );
}
