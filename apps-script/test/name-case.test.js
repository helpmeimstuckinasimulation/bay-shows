'use strict';
// Act names in caps -> heading case (v2.96, src/NameCase.js). Names are from the
// 2026-12-27 feed.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript, plain } = require('./harness');

const s = loadScript({ now: '2026-12-27T20:00:00Z' });
const fix = (table, loud) => Object.entries(table).forEach(([from, to]) => assert.equal(s.fixNameCase_(from, loud), to));

test('shouted phrases become heading case', () => fix({
  'REGGAE SUNDAY : STRICTLY ROCKERS REGGAE DANCE PARTY!': 'Reggae Sunday : Strictly Rockers Reggae Dance Party!',
  'KRAZY FOR KARAOKE!': 'Krazy for Karaoke!',
  'PLEASE DON’T EAT ME': 'Please Don’t Eat Me',
  'IT’S A KUMBIA DARK NEW YEARS EVE SHOW': 'It’s a Kumbia Dark New Years Eve Show',
  'THE 90s SIMPSON’S TRIVIA HAPPY HOUR!': 'The 90s Simpson’s Trivia Happy Hour!',
  'A DOLLS DEMISE': 'A Dolls Demise',
  'THE LOW FOG': 'The Low Fog', 'DJ EZ': 'DJ EZ',
  'DJ SERGE AND DJ KYLE': 'DJ Serge and DJ Kyle',
  'LARRY-OKE!!': 'Larry-Oke!!',
  "SHANE MCGOWAN O'BRIEN": "Shane McGowan O'Brien",
}));

test('a shouted part of a mixed name is fixed, initials and codes are kept', () => fix({
  "THE TRL PARTY: The Ultimate 2000's Throwback Party": "The TRL Party: The Ultimate 2000's Throwback Party",
  '23rd Annual IN THE NAME OF LOVE: TRIBUTE TO DR. MARTIN LUTHER KING JR.': '23rd Annual in the Name of Love: Tribute to Dr. Martin Luther King Jr.',
  '2001: A SPACE ODYSSEY in 70MM': '2001: A Space Odyssey in 70MM',
  "NCAA Men's Basketball Championship": "NCAA Men's Basketball Championship",
  'SFJAZZ Collective': 'SFJAZZ Collective',
}));

test('one word: fixed when long and readable, or when the source shouts', () => {
  fix({ INTERZONE: 'Interzone', PRIMUS: 'Primus', KLUSH: 'KLUSH', GVBE: 'GVBE', ARMNHMR: 'ARMNHMR', KR3TURE: 'KR3TURE', 'H.E.R.': 'H.E.R.', 'Y&T': 'Y&T', STS9: 'STS9' }, false);
  fix({ HELD: 'Held', ULYSSESCFM: 'Ulyssescfm', 'H.E.R.': 'H.E.R.', JTVK: 'JTVK', KR3TURE: 'KR3TURE' }, true);
});

test('small words inside a name are lower case; the rest is untouched', () => fix({
  'Jason Isbell And The 400 Unit': 'Jason Isbell and the 400 Unit',
  'Dogs In A Pile': 'Dogs in a Pile',
  'A Delinquent New Year - The Purge': 'A Delinquent New Year - The Purge',
  'dj The Holy Toast': 'dj The Holy Toast',
  'Jump In!': 'Jump In!', 'The The': 'The The', 'Vitamin A Band': 'Vitamin A Band',
  fakemink: 'fakemink', 'dog.emo': 'dog.emo', '': '', '311': '311', 'ADÉLA Ångström': 'ADÉLA Ångström',
}));

test('MusicBrainz capitals: mixed case is used, one-word caps confirm caps, weak matches are ignored', () => {
  const e = (mbName, tags = [{ name: 'rock', count: 1 }]) => ({ mbName, tags, links: { musicbrainz: 'https://musicbrainz.org/artist/x' } });
  const cache = {
    mike: e('MIKE'), skala: e('SKALA'), 'andy mckee': e('Andy McKee'), 'evan giia': e('EVAN GIIA'), cake: e('CAKE'),
    lisa: e('LiSA'), 'fear of horses': e('fear of horses'), nsqk: e('Nsqk'), 'mayya blue': e('MayYa Blue', []),
    'steal the show': e('Steal The Show'),
  };
  const at = (n, loud) => s.actNameCase_(n, !!loud, cache);
  assert.equal(at('MIKE'), 'MIKE');
  assert.equal(at('SKALA', true), 'SKALA');
  assert.equal(at('Andy Mckee'), 'Andy McKee');
  assert.equal(at('EVAN GIIA'), 'Evan Giia');
  assert.equal(at('Cake'), 'Cake');
  assert.equal(at('Lisa'), 'Lisa');
  assert.equal(at('Fear Of Horses'), 'Fear of Horses');
  assert.equal(at('NSQK'), 'NSQK');
  assert.equal(at('MAYYA BLUE'), 'Mayya Blue');
  assert.equal(at('Steal the Show'), 'Steal the Show');
});

test('applyNameCase_: judged per venue source; community adds and the off switch are left alone', () => {
  const feed = () => [
    { s: 'knockout', v: 'The Knockout', a: ['MALAPHOR', 'HORSE RIDER'] },
    { s: 'knockout', v: 'The Knockout', a: ['HELD', 'CHILD EATER', 'Edgar'] },
    { s: '19hz', v: 'F8', a: ['MISH', 'Someone Else'] },
    { s: 'community', community: true, v: 'The Knockout', a: ['TYPED BY HAND'] },
  ];
  const evs = feed();
  assert.equal(s.applyNameCase_(evs, {}), 4);
  assert.deepEqual(plain(evs.map((e) => e.a)), [['Malaphor', 'Horse Rider'], ['Held', 'Child Eater', 'Edgar'], ['MISH', 'Someone Else'], ['TYPED BY HAND']]);
  assert.equal(s.applyNameCase_(evs, {}), 0, 'stable on a second pass');
  const off = loadScript({ now: '2026-12-27T20:00:00Z', scriptProperties: { NAME_CASE_OFF: '1' } });
  const same = feed();
  off.applyNameCase_(same, {});
  assert.deepEqual(plain(same), feed());
});

test('DICE titles split at "ft" and "with" only as whole words', () => {
  const bands = (name) => plain(s.diceParseEvent({ id: 'x', name, dates: { event_start_date: '2027-01-20T20:00:00-08:00' } }, { name: 'The Knockout', city: 'San Francisco' }, '2026-12-27').bands);
  assert.deepEqual(bands('HEAVY LIFTER, COWBOY BEAUTY QUEEN, HELD'), ['HEAVY LIFTER', 'COWBOY BEAUTY QUEEN', 'HELD']);
  assert.deepEqual(bands('Defeater with Withered ft. Swift w/ Loft'), ['Defeater', 'Withered', 'Swift', 'Loft']);
});
