import { useEffect, useState } from 'react';

// Sound in the Posts feed, shared by every post with a video or a song: it starts off, and turning it on or off on one post does it for all of them.
// When the last of them leaves the screen (the Posts page is closed) it goes back to off for next time.
let soundOn = false;
let shown = 0;
const listeners = new Set();

export function setPostSound(on) {
  if (soundOn === on) return;
  soundOn = on;
  listeners.forEach((f) => f(on));
}
export const postSoundOn = () => soundOn;

export function usePostSound() {
  const [on, setOn] = useState(soundOn);
  useEffect(() => {
    shown += 1;
    listeners.add(setOn);
    setOn(soundOn);
    return () => {
      listeners.delete(setOn);
      shown -= 1;
      if (shown <= 0) { shown = 0; soundOn = false; }
    };
  }, []);
  return [on, setPostSound];
}
