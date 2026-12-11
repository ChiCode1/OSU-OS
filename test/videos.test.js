import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { CHAPTER_VIDEOS, videoUrl } from '../src/videos.js';

const chapterIds = readdirSync('src/chapters').filter((f) => f.endsWith('.js') && !f.startsWith('_'))
  .map((f) => readFileSync(`src/chapters/${f}`, 'utf8').match(/registerChapter\(\{\s*id: '([^']+)'/)[1]);

test('every built chapter has two to four videos, and every video belongs to a chapter', () => {
  for (const id of chapterIds) {
    const n = (CHAPTER_VIDEOS[id] || []).length;
    assert.ok(n >= 2 && n <= 4, `${id} has ${n} videos`);
  }
  for (const id of Object.keys(CHAPTER_VIDEOS)) assert.ok(chapterIds.includes(id), `no chapter ${id}`);
});

test('every video has a YouTube id, title, channel and note, and none repeats', () => {
  const all = Object.values(CHAPTER_VIDEOS).flat();
  for (const v of all) {
    assert.match(v.id, /^[A-Za-z0-9_-]{11}$/);
    for (const k of ['title', 'channel', 'note']) assert.ok(v[k] && v[k].trim(), `${v.id} ${k}`);
    assert.equal(videoUrl(v), `https://www.youtube.com/watch?v=${v.id}`);
  }
  assert.equal(new Set(all.map((v) => v.id)).size, all.length);
});
