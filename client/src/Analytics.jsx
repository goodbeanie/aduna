import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import { Icon } from './ui.jsx';
import { compact, nameOf } from './postfmt.js';
import './posts.css';

// /posts/analytics: the numbers for your own posts, from GET /api/posts/analytics. Creator accounts get the whole site and can switch to their own.
const CARDS = [
  ['posts', 'Posts'], ['authors', 'People posting'], ['views', 'Views'], ['viewers', 'Viewers'], ['likes', 'Likes'], ['comments', 'Comments'], ['shares', 'Shares'],
  ['follows', 'Follows'], ['pictures', 'With a picture'], ['attached', 'With a server or item'], ['hidden', 'Hidden'], ['reports', 'Reports'],
];

function Chart({ daily }) {
  const max = Math.max(1, ...daily.map((d) => d.posts + d.comments));
  return (
    <div className="an-chart">
      <div className="an-bars" role="img" aria-label="Posts and comments per day">
        {daily.map((d) => (
          <div key={d.day} className="an-col" title={`${d.day}: ${d.posts} posts, ${d.comments} comments`}>
            <span className="an-comments" style={{ height: (d.comments / max) * 100 + '%' }} />
            <span className="an-posts" style={{ height: (d.posts / max) * 100 + '%' }} />
          </div>
        ))}
      </div>
      <div className="an-legend muted small">
        <span><i className="an-dot an-posts" /> Posts</span>
        <span><i className="an-dot an-comments" /> Comments</span>
        <span className="grow" />
        <span>{daily[0].day} to {daily[daily.length - 1].day}</span>
      </div>
    </div>
  );
}

// Views per day, in its own chart because there are usually far more of them than posts.
function ViewsChart({ daily }) {
  const max = Math.max(1, ...daily.map((d) => d.views || 0));
  return (
    <div className="an-chart">
      <div className="an-bars" role="img" aria-label="Views per day">
        {daily.map((d) => (
          <div key={d.day} className="an-col" title={`${d.day}: ${d.views || 0} views`}>
            <span className="an-views" style={{ height: ((d.views || 0) / max) * 100 + '%' }} />
          </div>
        ))}
      </div>
      <div className="an-legend muted small">
        <span><i className="an-dot an-views" /> Views</span>
        <span className="grow" />
        <span>{daily[0].day} to {daily[daily.length - 1].day}</span>
      </div>
    </div>
  );
}

export default function Analytics() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [mine, setMine] = useState(false);
  useEffect(() => { document.title = 'Post analytics - Aduna'; }, []);
  useEffect(() => {
    let live = true;
    setErr('');
    api('/posts/analytics' + (mine ? '?scope=mine' : '')).then((r) => { if (live) setData(r); }).catch((e) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [mine]);

  const own = data?.scope === 'mine';
  const last = data ? data.daily.reduce((n, d) => ({ posts: n.posts + d.posts, comments: n.comments + d.comments, views: n.views + (d.views || 0) }), { posts: 0, comments: 0, views: 0 }) : null;
  return (
    <section className="chat posts pgl an-page">
      <header className="chat-head">
        <a className="icon-btn pgl-back" title="Back to posts" aria-label="Back to posts" href="/posts"><Icon name="back" size={22} /></a>
        <span className="hash"><Icon name="camera" size={20} /></span>
        <h3>Analytics</h3>
        {data?.canSeeAll && <button type="button" className="btn small-btn pst-mine" onClick={() => setMine(!mine)}>{mine ? 'Whole site' : 'Just my posts'}</button>}
      </header>
      <div className="pst-body">
        <div className="an-wrap">
          {err && <div className="pst-gone"><p className="muted">{err}</p><a className="btn" href="/posts">Back to posts</a></div>}
          {!err && !data && <p className="muted pst-note">Loading…</p>}
          {data && (
            <>
              <div className="an-cards">
                {CARDS.filter(([key]) => !(own && key === 'authors')).map(([key, label]) => <div key={key} className="an-card"><b>{compact(data.totals[key])}</b><span>{own && key === 'follows' ? 'Followers' : label}</span></div>)}
              </div>
              <h4 className="an-h">Last {data.daily.length} days</h4>
              <p className="muted small">{last.posts} posts and {last.comments} comments. Likes and shares are not dated, so they are only in the totals.</p>
              <Chart daily={data.daily} />
              <h4 className="an-h">Views</h4>
              <p className="muted small">{compact(last.views)} views in the last {data.daily.length} days. A view is counted when someone has a post on screen for a moment; looking at your own posts does not count, and posts only have views from when counting started.</p>
              <ViewsChart daily={data.daily} />
              <h4 className="an-h">Top posts</h4>
              {data.topPosts.length === 0 && <p className="muted pst-note">No posts yet.</p>}
              <ul className="an-list">
                {data.topPosts.map((p) => (
                  <li key={p.id}>
                    <a href={'/posts/' + p.id}>{p.text || '(picture)'}</a>
                    <span className="muted small">{nameOf(p.author)}{p.hidden ? ' · hidden' : ''}</span>
                    <span className="an-nums">{compact(p.views || 0)} views · {compact(p.likes)} likes · {compact(p.comments)} comments · {compact(p.shares)} shares</span>
                  </li>
                ))}
              </ul>
              {!own && (
                <>
                  <h4 className="an-h">Top people</h4>
                  {data.topAuthors.length === 0 && <p className="muted pst-note">Nobody has posted yet.</p>}
                  <ul className="an-list">
                    {data.topAuthors.map((a) => (
                      <li key={a.authorId}>
                        {a.user ? <a href={'/posts/u/' + encodeURIComponent(a.user.id)}>{nameOf(a.user)}</a> : <span>Deleted user</span>}
                        <span className="muted small">{a.posts} posts</span>
                        <span className="an-nums">{compact(a.views || 0)} views · {compact(a.likes)} likes · {compact(a.comments)} comments · {compact(a.shares)} shares</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
