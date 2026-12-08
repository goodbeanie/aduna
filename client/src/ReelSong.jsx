import React, { useEffect, useRef, useState } from 'react';
import { Icon } from './ui.jsx';
import { songUrl } from './ProfileSong.jsx';

// The song of a post in the reels feed. It plays by itself while the post is on screen, loops the part the author picked, and stops when you scroll on.
// The cover sits in the bottom right corner (press it to see every post with the song) and the speaker in the top right mutes it. Mute is shared by every post, so
// it stays the way you left it while you scroll. A browser can refuse sound before the page has been touched: the song then plays muted and the
// speaker turns the sound on.
let feedMuted = false;
const listeners = new Set();
function setFeedMuted(v) { feedMuted = v; listeners.forEach((f) => f(v)); }
let nowPlaying = null;

// The name of the song and its artist under the caption. A name that is too long for the space slides from side to side so all of it can be read.
export function SongLine({ song, onOpen }) {
  const box = useRef(null);
  const text = useRef(null);
  const [shift, setShift] = useState(0);
  const label = (song.title || 'Song').slice(0, 60) + (song.artist ? ` · ${song.artist}` : '');

  useEffect(() => {
    const b = box.current, t = text.current;
    if (!b || !t) return undefined;
    const measure = () => { const over = t.scrollWidth - b.clientWidth; setShift(over > 1 ? Math.ceil(over) : 0); };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(b);
    return () => ro.disconnect();
  }, [label]);

  const inner = (
    <>
      <Icon name="music" size={13} />
      <span ref={box} className={'rl-songbox' + (shift ? ' slide' : '')} style={shift ? { '--shift': `-${shift}px`, '--dur': `${Math.round(4 + shift / 25)}s` } : undefined}>
        <span ref={text} className="rl-songtext">{label}</span>
      </span>
    </>
  );
  if (!onOpen) return <p className="rl-songline">{inner}</p>;
  return <button type="button" className="rl-songline rl-songlink" onClick={() => onOpen(song)} title="Posts with this song">{inner}</button>;
}

// `tap` goes up by one each time the post is tapped once (see PostCard): that pauses the song, or plays it again. Scrolling away forgets the pause.
// `showPaused` draws the big play sign while paused; a video post leaves it out, as its own tap already shows one.
export default function ReelSong({ song, onOpen, tap = 0, showPaused = true }) {
  const audio = useRef(null);
  const box = useRef(null);
  const onScreen = useRef(false);
  const playNow = useRef(null);
  const userPaused = useRef(false);
  const [muted, setMuted] = useState(feedMuted);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [stopped, setStopped] = useState(false);
  const src = songUrl(song);
  const start = Number.isFinite(song.start) && song.start >= 0 ? song.start : 0;
  const end = Number.isFinite(song.end) && song.end > start ? song.end : Infinity;

  useEffect(() => {
    listeners.add(setMuted);
    setMuted(feedMuted);
    return () => { listeners.delete(setMuted); };
  }, []);

  useEffect(() => { if (audio.current) audio.current.muted = muted; }, [muted]);

  useEffect(() => {
    const el = box.current, a = audio.current;
    setPlaying(false); setFailed(false); setStopped(false);
    userPaused.current = false;
    if (!el || !a || typeof IntersectionObserver === 'undefined') return undefined;
    function play() {
      if (userPaused.current) return;
      if (a.currentTime < start || a.currentTime >= end - 0.05) a.currentTime = start;
      if (nowPlaying && nowPlaying !== a) nowPlaying.pause();
      nowPlaying = a;
      a.muted = feedMuted;
      a.play().catch((e) => {
        if (e && e.name === 'NotAllowedError' && !a.muted) { setFeedMuted(true); a.muted = true; a.play().catch(() => setFailed(true)); }
        else if (!e || e.name !== 'AbortError') setFailed(true);
      });
    }
    playNow.current = play;
    const io = new IntersectionObserver(([e]) => {
      onScreen.current = e.intersectionRatio >= 0.5;
      if (onScreen.current) play(); else { a.pause(); userPaused.current = false; setStopped(false); }
    }, { threshold: [0, 0.5, 1] });
    io.observe(el);
    const visibility = () => { if (document.hidden) a.pause(); else if (onScreen.current) play(); };
    document.addEventListener('visibilitychange', visibility);
    return () => {
      io.disconnect();
      document.removeEventListener('visibilitychange', visibility);
      a.pause();
      if (nowPlaying === a) nowPlaying = null;
      playNow.current = null;
    };
  }, [src, start, end]);

  useEffect(() => {
    const a = audio.current;
    if (!tap || !a || failed) return;
    if (userPaused.current) { userPaused.current = false; setStopped(false); if (playNow.current) playNow.current(); }
    else { userPaused.current = true; setStopped(true); a.pause(); }
  }, [tap]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!src) return null;
  const title = (song.title || 'Song').slice(0, 60);

  function toggleMute() {
    const next = !muted;
    setFeedMuted(next);
    if (!next) { userPaused.current = false; setStopped(false); if (playNow.current) playNow.current(); } // the press lets the sound start
  }
  function onTime(e) {
    const a = e.currentTarget;
    if (a.currentTime >= end) a.currentTime = start;
  }
  function onEnded() {
    const a = audio.current;
    if (!a) return;
    a.currentTime = start;
    if (onScreen.current && !userPaused.current) a.play().catch(() => setPlaying(false));
  }

  return (
    <>
      {stopped && showPaused && <span className="rl-paused" aria-hidden="true"><Icon name="play" size={34} /></span>}
      <button type="button" ref={box} className={'rl-cover' + (playing ? ' on' : '')} onClick={() => onOpen && onOpen(song)} disabled={!onOpen}
        aria-label={`Posts with ${title}`} title={failed ? 'This song could not be played. Press to see posts with it' : 'Posts with this song'}>
        {song.art ? <img src={song.art} alt="" draggable={false} /> : <Icon name="music" size={22} />}
      </button>
      <button type="button" className="rl-mute" onClick={toggleMute} disabled={failed} aria-pressed={muted}
        aria-label={muted ? 'Unmute' : 'Mute'} title={muted ? 'Muted. Press to listen' : 'Press to mute'}>
        <Icon name={muted ? 'speakeroff' : 'speaker'} size={20} />
      </button>
      <audio ref={audio} src={src} preload="none" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onTimeUpdate={onTime} onEnded={onEnded} onError={() => setFailed(true)} />
    </>
  );
}
