import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import { Icon } from './ui.jsx';
import { hasFeature } from './features.js';

// Settings > External pages: the pages that live outside the app shell, one row each. Posts only shows once the feature is on for this person,
// and Admin only for staff (the same /admin/me check the admin page makes).
export function ExternalPages({ me }) {
  const [staff, setStaff] = useState(false);
  useEffect(() => {
    let live = true;
    api('/admin/me').then(() => { if (live) setStaff(true); }).catch(() => {});
    return () => { live = false; };
  }, []);

  const pages = [
    ['/dev', 'Developer', 'Bots, API tokens and themes', 'code'],
    ['/art', 'Artist', 'Shop items and sticker packs', 'palette'],
    ['/affiliate', 'Affiliate', 'Videos about Aduna and your link name', 'link'],
    ['/payments', 'Payments', 'Your plan and purchase history', 'coin'],
    ...(hasFeature(me, 'social-posts') ? [['/posts', 'Posts', 'The feed, your posts and analytics', 'message']] : []),
    ...(staff ? [['/admin', 'Admin', 'Moderation and site tools', 'shield']] : []),
  ];

  return (
    <div className="ext-list">
      {pages.map(([href, name, about, icon]) => (
        <a key={href} className="ext-row" href={href}>
          <Icon name={icon} size={20} />
          <span className="ext-text"><b>{name}</b><small className="muted">{about}</small></span>
          <Icon name="chevron" size={14} className="ext-go" />
        </a>
      ))}
    </div>
  );
}
