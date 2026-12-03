// Short, stable codes for box links ("#box=kqfmmztb2wpax-b20"): every chocolate
// gets 4 letters, every shop and flavour 3, made from a hash of its file name
// or name, so adding a product doesn't change anyone's links. The build works
// them out and puts them in data.json; the page reads and writes links with them.
const LETTERS = 'abcdefghijklmnopqrstuvwxyz';

// FNV-1a: a small, fast hash that gives the same number everywhere.
function hash(s) {
  let h = 0x811c9dc5;
  for (const ch of String(s)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

export function letters(s, n) {
  let h = hash(s);
  let out = '';
  for (let i = 0; i < n; i++) {
    out += LETTERS[h % 26];
    h = Math.floor(h / 26);
  }
  return out;
}

// A code for each key. Two keys rarely get the same letters; when they do, the
// one that sorts later is hashed again, so the other keeps its code.
export function assignCodes(keys, n) {
  const out = {};
  const used = new Set();
  for (const key of [...new Set(keys)].sort()) {
    let code = letters(key, n);
    for (let salt = 1; used.has(code); salt++) code = letters(`${key}#${salt}`, n);
    used.add(code);
    out[key] = code;
  }
  return out;
}
