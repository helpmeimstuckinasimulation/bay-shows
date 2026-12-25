'use strict';
// v2.89: which shows that only 19hz lists are live acts, not club nights
// (liveActsOn19hz_ in EventTypes.js; `lv` in the feed).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript, plain } = require('./harness');

const s = loadScript({ now: '2026-12-25T20:00:00Z' });
const tx = Object.assign({}, s.__exports.SG2G, {
  'hip-hop': 'Hip-Hop/R&B', 'r&b': 'Hip-Hop/R&B', soul: 'Jazz/Soul', 'death metal': 'Metal', punk: 'Punk/HC',
  house: 'Electronic', techno: 'Electronic',
});
const act = tag => ({ tags: [{ name: tag, count: 5 }], links: {}, ts: '2026-12-01' });
const cache = {
  'big sean': act('hip-hop'), 'leon thomas': act('r&b'), 'durand bernarr': act('soul'),
  nile: act('death metal'), influence: act('punk'), kaytranada: act('house'),
};
const build = (title, extra) => plain(s.classifyEvent(
  { _parsed: s.parse19hzTitle(title), date: '2026-12-31', title, venue: '', area: '', time_start: '', time_end: '', ...extra },
  { events: {} }, cache, {}, {}, tx));

test('a hip-hop and R&B bill is marked live', () => {
  const ev = build('Big Sean, Leon Thomas, Unknown Opener @ The Hibernia (San Francisco)hip-hop, R&B');
  assert.deepEqual([ev.s, ev.et, ev.lv], ['19hz', 'live', 1]);
  assert.equal(plain(s.compactEventV2_(ev, null)).lv, 1, 'sent in the compact feed');
});

test('club nights stay unmarked', () => {
  const no = (title, why) => assert.equal(build(title).lv, undefined, why);
  no('Nile, Influence @ Halcyon (San Francisco)house', 'DJs who share names with bands: 19hz says house');
  no('Big Sean, Leon Thomas @ Club (San Francisco)hip-hop, house', 'one electronic genre is enough');
  no('Big Sean, Leon Thomas, Kaytranada @ Club (San Francisco)hip-hop', 'an electronic act');
  no('Big Sean, DJ Nobody @ Club (San Francisco)hip-hop', 'only one act has a known genre');
  no('Big Sean, Big Sean @ Club (San Francisco)hip-hop', 'the same act twice');
  no('Nile, Influence @ Club (San Francisco)', 'no genre listed');
});

test('a night typed as something else, or from another source, is unmarked', () => {
  assert.equal(build('Hip-Hop Dance Party: Big Sean, Leon Thomas @ Club (San Francisco)hip-hop').lv, undefined);
  const other = plain(s.classifyEvent({ bands: ['Big Sean', 'Leon Thomas'], date: '2026-12-31', venue: 'Hall', _source: 'ticketmaster', _hzTags: ['hip-hop'] },
    { events: {} }, cache, {}, {}, tx));
  assert.equal(other.lv, undefined);
});
