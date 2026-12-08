import { test } from 'node:test';
import assert from 'node:assert/strict';
import { networkOf, pickedPost } from './picked.mjs';

test('works out the network from the address', () => {
  assert.equal(networkOf('https://www.reddit.com/r/veganuk/comments/1gjirhe/comment/lvdfnd4/'), 'Reddit');
  assert.equal(networkOf('https://www.facebook.com/reel/1270137121814953/'), 'Facebook');
  assert.equal(networkOf('https://www.tiktok.com/@someone/video/7316808455640075553'), 'TikTok');
  assert.equal(networkOf('https://youtu.be/abc'), 'YouTube');
  assert.equal(networkOf('https://example.org/post'), 'example.org');
});

test('tidies a picked post', () => {
  const p = pickedPost({ url: 'https://www.tiktok.com/@a/video/7316808455640075553', says: '  Mint  crisp ', chocolates: ['mint', 'nope'] }, ['mint']);
  assert.equal(p.network, 'TikTok');
  assert.equal(p.date, '2023-12-26');
  assert.equal(p.says, 'Mint crisp');
  assert.deepEqual(p.chocolates, ['mint']);
  assert.deepEqual(p.unknown, ['nope']);
  // The editor's chocolate picker stores the file's path.
  assert.deepEqual(pickedPost({ url: 'https://x.com/a/status/1', chocolates: ['content/chocolates/mint.yml', ' mint '] }, ['mint']).chocolates, ['mint', 'mint']);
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
