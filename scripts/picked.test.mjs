import { test } from 'node:test';
import assert from 'node:assert/strict';
import { networkOf, embedOf, pickedPost } from './picked.mjs';

test('works out the network from the address', () => {
  assert.equal(networkOf('https://www.reddit.com/r/veganuk/comments/1gjirhe/comment/lvdfnd4/'), 'Reddit');
  assert.equal(networkOf('https://www.facebook.com/reel/1270137121814953/'), 'Facebook');
  assert.equal(networkOf('https://www.tiktok.com/@someone/video/7316808455640075553'), 'TikTok');
  assert.equal(networkOf('https://youtu.be/abc'), 'YouTube');
  assert.equal(networkOf('https://example.org/post'), 'example.org');
});

test('builds each network\'s embed address', () => {
  assert.equal(embedOf('https://www.reddit.com/r/veganuk/comments/1gjirhe/comment/lvdfnd4/?context=3&share_id=x').src,
    'https://embed.reddit.com/r/veganuk/comments/1gjirhe/comment/lvdfnd4/?embed=true&theme=light&context=1');
  assert.equal(embedOf('https://www.reddit.com/r/vegan/comments/abc123/some_title/').src,
    'https://embed.reddit.com/r/vegan/comments/abc123/?embed=true&theme=light');
  assert.equal(embedOf('https://www.tiktok.com/@a/video/7316808455640075553').src,
    'https://www.tiktok.com/player/v1/7316808455640075553?description=1&music_info=1');
  assert.match(embedOf('https://www.facebook.com/reel/1270137121814953/').src, /^https:\/\/www\.facebook\.com\/plugins\/video\.php\?href=https%3A%2F%2Fwww\.facebook\.com%2Freel%2F1270137121814953%2F/);
  assert.match(embedOf('https://www.facebook.com/somepage/posts/123').src, /plugins\/post\.php/);
  assert.equal(embedOf('https://www.instagram.com/p/AbC_1/').src, 'https://www.instagram.com/p/AbC_1/embed/captioned/');
  assert.equal(embedOf('https://www.youtube.com/watch?v=xyz').src, 'https://www.youtube-nocookie.com/embed/xyz');
  assert.equal(embedOf('https://example.org/post'), null);
});

test('tidies a picked post', () => {
  const p = pickedPost({ url: 'https://www.tiktok.com/@a/video/7316808455640075553', says: '  Mint  crisp ', chocolates: ['mint', 'nope'] }, ['mint']);
  assert.equal(p.network, 'TikTok');
  assert.equal(p.date, '2023-12-26');
  assert.equal(p.says, 'Mint crisp');
  assert.deepEqual(p.chocolates, ['mint']);
  assert.deepEqual(p.unknown, ['nope']);
  assert.equal(pickedPost({ url: 'https://www.facebook.com/reel/1/', embed: false }, []).embed, null);
  assert.equal(pickedPost({ url: 'not a link' }, []), null);
  assert.equal(pickedPost({ url: 'https://www.facebook.com/reel/1/', box: true }, []).box, true);
  assert.equal(p.box, false);
});

test('keeps a picture saved on the site, not one from elsewhere', () => {
  const at = (image, image_alt) => pickedPost({ url: 'https://www.facebook.com/reel/1/', image, image_alt }, []);
  assert.deepEqual(at('/images/posts/a.jpg', ' A tin ').image, { src: 'images/posts/a.jpg', alt: 'A tin' });
  assert.equal(at('site/images/a.jpg').image.src, 'images/a.jpg');
  assert.equal(at('https://cdn.example/a.jpg').image, null);
  assert.equal(at('https://cdn.example/a.jpg').bad_image, 'https://cdn.example/a.jpg');
  assert.equal(at('').image, null);
});
