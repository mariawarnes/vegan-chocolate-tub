// Social media posts picked by hand (content/social.yml, picked_posts): any
// network, each shown on the chocolates it mentions. The page only loads the
// post itself (an embed from Reddit, Facebook, TikTok…) when someone asks to see
// it, so nobody is tracked by those sites just for opening a chocolate.

const host = (url) => {
  try { return new URL(url).hostname.replace(/^(www|m|old|new|vm)\./, ''); } catch { return ''; }
};

export function networkOf(url) {
  const h = host(url);
  if (/(^|\.)reddit\.com$|^redd\.it$/.test(h)) return 'Reddit';
  if (/(^|\.)facebook\.com$|^fb\.watch$/.test(h)) return 'Facebook';
  if (/(^|\.)tiktok\.com$/.test(h)) return 'TikTok';
  if (/(^|\.)instagram\.com$/.test(h)) return 'Instagram';
  if (/(^|\.)youtube\.com$|^youtu\.be$/.test(h)) return 'YouTube';
  if (h === 'bsky.app') return 'Bluesky';
  if (/(^|\.)threads\.(net|com)$/.test(h)) return 'Threads';
  return h || 'Link';
}

// The address of the network's own embed for a post, and the size it needs,
// or null when it has none (or embed: false).
export function embedOf(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  const net = networkOf(url);
  const path = u.pathname;
  if (net === 'Reddit') {
    // /r/sub/comments/post/comment/id/ or the older /r/sub/comments/post/slug/id/
    const m = path.match(/^\/r\/([^/]+)\/comments\/([a-z0-9]+)(?:\/comment\/([a-z0-9]+)|\/[^/]+\/([a-z0-9]+))?/i);
    if (!m) return null;
    const comment = m[3] || m[4];
    return {
      src: `https://embed.reddit.com/r/${m[1]}/comments/${m[2]}/${comment ? `comment/${comment}/` : ''}?embed=true&theme=light${comment ? '&context=1' : ''}`,
      width: 500, height: comment ? 360 : 520,
    };
  }
  if (net === 'TikTok') {
    const m = path.match(/\/video\/(\d+)/);
    return m ? { src: `https://www.tiktok.com/player/v1/${m[1]}?description=1&music_info=1`, width: 325, height: 578 } : null;
  }
  if (net === 'Facebook') {
    const video = /\/(reel|videos|watch)\b/.test(path) || u.hostname === 'fb.watch';
    return {
      src: `https://www.facebook.com/plugins/${video ? 'video' : 'post'}.php?href=${encodeURIComponent(url)}&show_text=true&width=350`,
      width: 350, height: video ? 620 : 520,
    };
  }
  if (net === 'Instagram') {
    const m = path.match(/^\/(?:[^/]+\/)?(p|reel|tv)\/([\w-]+)/);
    return m ? { src: `https://www.instagram.com/${m[1]}/${m[2]}/embed/captioned/`, width: 400, height: 640 } : null;
  }
  if (net === 'YouTube') {
    const id = u.hostname === 'youtu.be' ? path.slice(1) : u.searchParams.get('v') || path.match(/\/(?:shorts|embed|live)\/([\w-]+)/)?.[1];
    if (!id) return null;
    const short = path.startsWith('/shorts/');
    return { src: `https://www.youtube-nocookie.com/embed/${id}`, width: short ? 315 : 560, height: short ? 560 : 315 };
  }
  return null;
}

// The date a post was made, when its address gives it away (TikTok's video
// ids start with the time in seconds).
function dateFromUrl(url) {
  if (networkOf(url) !== 'TikTok') return null;
  const id = url.match(/\/video\/(\d{15,})/)?.[1];
  if (!id) return null;
  const d = new Date(Number(BigInt(id) >> 32n) * 1000);
  return d.getFullYear() > 2015 && d <= new Date() ? d.toISOString().slice(0, 10) : null;
}

// The picture shown on the card: a file saved on this site (uploaded in the
// editor to site/images), never one loaded from the network itself.
function imageOf(raw) {
  const s = String(raw.image || '').trim();
  if (!s) return { image: null, bad_image: null };
  if (/^[a-z]+:/i.test(s)) return { image: null, bad_image: s };
  const src = s.replace(/^\/+/, '').replace(/^site\//, '');
  return { image: { src, alt: String(raw.image_alt || '').replace(/\s+/g, ' ').trim() }, bad_image: null };
}

const dateText = (v) => {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v ?? '').trim();
  return /^\d{4}(-\d{2}(-\d{2})?)?$/.test(s) ? s : null;
};

// One picked_posts entry, tidied for the page. Unknown chocolates are dropped
// and reported in `unknown`.
export function pickedPost(raw, chocolateIds) {
  const url = String(raw?.url || '').trim();
  if (!/^https?:\/\//.test(url)) return null;
  const ids = new Set(chocolateIds);
  const listed = (Array.isArray(raw.chocolates) ? raw.chocolates : String(raw.chocolates || '').split(','))
    .map((s) => String(s || '').trim()).filter(Boolean);
  return {
    url,
    network: networkOf(url),
    author: String(raw.author || '').trim() || null,
    date: dateText(raw.date) || dateFromUrl(url),
    says: String(raw.says || '').replace(/\s+/g, ' ').trim() || null,
    chocolates: listed.filter((id) => ids.has(id)),
    unknown: listed.filter((id) => !ids.has(id)),
    // A post showing a whole box or tin also shows under "Boxes people built".
    box: raw.box === true,
    ...imageOf(raw),
    embed: raw.embed === false ? null : embedOf(url),
  };
}
