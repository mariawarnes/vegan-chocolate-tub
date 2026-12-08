// Social media posts picked by hand (content/social.yml, picked_posts): any
// network, each shown on the chocolates it mentions, with its picture saved on
// this site and a link to the post itself. Nothing is loaded from the network.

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
    // The editor's picker stores the file's path (content/chocolates/vegolino.yml);
    // typed by hand it's the file name (vegolino). Either gives the chocolate's id.
    .map((s) => String(s || '').trim().replace(/^.*\//, '').replace(/\.ya?ml$/i, '')).filter(Boolean);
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
  };
}
