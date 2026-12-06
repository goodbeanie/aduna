import React, { useState } from 'react';
import { useLinkCards } from './linkpreview.js';
import { useLinkOk } from './LinkGuard.jsx';

// The card under a message with a link, like the ones other chat apps show: the site's name, the page's title (a link), its description and its picture.
// A YouTube link shows the video's thumbnail with a play button; pressing it opens YouTube in a new tab (nothing of YouTube is loaded into Aduna).
// The picture is passed on by Aduna's server (/api/embeds/image), so the person reading never contacts the site. The server has already refused
// blocklisted and Safe Browsing links; the browser's own checks run here too (lookalikes, shorteners, downloads), so a link that shows as "hidden" in
// the text never gets a card.
const open = { target: '_blank', rel: 'noopener noreferrer nofollow' };

function Card({ c }) {
  const ok = useLinkOk(c.url);
  const [imgOk, setImgOk] = useState(true);
  if (!ok) return null;
  const showImg = !!c.image && imgOk;
  return (
    <div className={'link-card' + (c.video ? ' video' : '') + (showImg ? ' has-img' : '')}>
      {c.site && <div className="lc-site">{c.site}</div>}
      <a className="lc-title" href={c.url} {...open}>{c.title || c.url}</a>
      {c.description && <div className="lc-desc">{c.description}</div>}
      {showImg && (
        <a className="lc-img" href={c.url} {...open} tabIndex={-1} aria-label={(c.video ? 'Watch: ' : 'Open: ') + (c.title || c.url)}>
          <img src={c.image} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setImgOk(false)} />
          {c.video && <span className="lc-play" aria-hidden="true" />}
        </a>
      )}
    </div>
  );
}

// `on` is false in direct messages and groups (end-to-end encrypted: the server never sees their links, so there is nothing to ask it).
export function LinkCards({ m, on }) {
  const cards = useLinkCards(m, on);
  if (!cards || !cards.length) return null;
  return <>{cards.map((c) => <Card key={c.url} c={c} />)}</>;
}
