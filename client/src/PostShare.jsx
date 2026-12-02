import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import { Avatar, Icon } from './ui.jsx';
import { imageUrl } from './image.js';
import { compact, nameOf } from './postfmt.js';
import './postshare.css';

// A post shared into a chat is a plain message: post:1:<post id>. The chat draws it as a preview card (who posted, the start of the text, the
// picture, the counts) that opens the post. Only the id travels, so the card always shows what the post really says, a deleted or hidden post
// stops showing, and nobody can fake a quote by typing a token. DMs stay end-to-end encrypted because the token is the whole message.
const SHARE_RE = /^post:1:([A-Za-z0-9_-]{1,64})$/;
export const isPostToken = (content) => typeof content === 'string' && content.startsWith('post:1:');
export const postToken = (id) => 'post:1:' + id;
export const parsePostShare = (content) => {
  const m = SHARE_RE.exec(String(content || '').trim());
  return m ? { id: m[1] } : null;
};

const seen = new Map(); // post id -> the post, so scrolling a chat does not ask again

export function PostShareCard({ share }) {
  const [post, setPost] = useState(() => seen.get(share.id) || null);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (seen.has(share.id)) { setPost(seen.get(share.id)); setGone(false); return undefined; }
    let live = true;
    setPost(null); setGone(false);
    api('/posts/' + encodeURIComponent(share.id))
      .then((r) => { seen.set(share.id, r.post); if (live) setPost(r.post); })
      .catch(() => { if (live) setGone(true); });
    return () => { live = false; };
  }, [share.id]);

  const href = '/posts/' + share.id;
  if (gone) {
    return <div className="ps-card ps-off"><Icon name="camera" size={16} /> <span>This post is not available.</span></div>;
  }
  if (!post) return <div className="ps-card ps-load" role="status" aria-label="Loading post"><i /><i /><i /></div>;
  const who = nameOf(post.author);
  return (
    <a className="ps-card" href={href} aria-label={`Post by ${who}`}>
      <span className="ps-head">
        <Avatar user={post.author || { id: 'gone', username: 'deleted', displayName: 'Deleted user', avatarColor: '#8c6b4f' }} size={28} />
        <span className="ps-who"><b>{who}</b>{post.author && post.author.username && <span>@{post.author.username}</span>}</span>
      </span>
      {post.text && <span className="ps-text">{post.text}</span>}
      {post.image && <img className="ps-pic" src={imageUrl(post.image)} alt="" loading="lazy" />}
      <span className="ps-foot">
        <span><Icon name="heart" size={14} /> {compact(post.likes)}</span>
        <span><Icon name="message" size={14} /> {compact(post.comments)}</span>
        <span className="ps-open">Open post</span>
      </span>
    </a>
  );
}

export default PostShareCard;
