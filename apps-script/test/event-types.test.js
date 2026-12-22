'use strict';
// Non-live-music screen (EventTypes.js, v2.58). Titles are real ones from the
// 2026-12-20 live feed that were listed on Bay Shows, plus live bills that must
// stay there (bands named "... Night" / "... Party", DJ openers, Yoke Lore).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScript } = require('./harness');

const ctx = loadScript();
const type = (acts, venue, ev) => ctx.inferEventType(acts.join(' · '), acts, venue || 'Some Venue', ev || {});

test('DJ nights go to Bay Club', () => {
  for (const acts of [
    ['LETTUCE ROCK DJs'], ['DJ Pin Drop'], ['DJ Huffy and D Unico'], ['DARCEY* and DJ Cait'],
    ['PURA Saturdays: Final PURA of 2026!'], ['Gasolina Reggaeton Party'], ['Emo Night Brooklyn'],
    ['Queer Club Classics', 'DJ Louie El Ser'], ['DANCE… 4 U: SLAYYYTER X CHARLI XCX NIGHT'],
    ['CRIMEWAVE: A Goth', 'Post-Punk', 'Darkwave Party'], ['2 Fast 2 Fiesta: A 2000s Latin Night'],
    ['THE TRL PARTY: The Ultimate 2000\'s Throwback Party'], ['Epicenter Sound System Takeover!'],
  ]) assert.equal(type(acts), 'dj', acts.join('; '));
});

test('film, karaoke and non-music shows go to Bay Other', () => {
  assert.equal(type(['FEMALE TROUBLE IN 35MM'], 'Castro Theatre'), 'film');
  assert.equal(type(['2001: A SPACE ODYSSEY in 70MM'], 'Castro Theatre'), 'film');
  assert.equal(type(['CHICAGO 25th ANNIVERSARY SING-ALONG', 'LADY CAMDEN'], 'Castro Theatre'), 'film');
  assert.equal(type(['Freakyoke 12/21'], 'Thee Stork Club'), 'karaoke');
  assert.equal(type(['Freakyoke'], 'Thee Stork Club'), 'karaoke');
  assert.equal(type(['LARRY-OKE!!'], "Smiley's Schooner Saloon"), 'karaoke');
  for (const acts of [
    ['Disney On Ice presents Jump In!', 'Disney On Ice'],
    ['Stars on Ice - U.S.'], ['Phoenix Pro Wrestling'], ["RuPaul's Drag Race Werq the World Tour"],
    ['Magic Of Lights: Gloey Adventure Pack'], ['Punk Yoga'],
  ]) assert.equal(type(acts), 'other', acts.join('; '));
  for (const acts of [["Graham Lustig's The Nutcracker"], ['Oakland Ballet']]) assert.equal(type(acts), 'dance', acts[0]);
});

test('live bills stay on Bay Shows', () => {
  for (const acts of [
    ['Three Dog Night'], ['Straight Tequila Night'], ['Party Force'], ['Pity Party'],
    ['Soothsayer', 'Low Caster', 'Party Force'], ['Chameleons', 'Rosegarden Funeral Party'],
    ["Swingin' Utters", 'Western Addiction', 'Seized Up', 'dj Nate'], ['Book Of Love', 'dj Shindog'],
    ['Dj Quik', 'Band'], ['Yoke Lore'], ['Smoke'], ['Broke'], ['Zepparella: Night 1'],
    ['San Francisco Gay Men\'s Chorus'], ['Count Basie Orchestra'], ['Whitney', 'Tyler Ballgame'],
    ['Shake It! Booty Band', 'Jean Fineberg & The Party Monsters'], ['Mystery Science Theater 3000 Live'],
  ]) assert.equal(type(acts, 'Castro Theatre'), 'live', acts.join('; '));
});

test('ticket seller category decides first', () => {
  assert.equal(type(['Dropout Improv'], 'The Masonic', { _tmSeg: 'Arts & Theatre', _tmGenre: 'Comedy' }), 'comedy');
  assert.equal(type(['Swan Lake'], 'War Memorial', { _tmSeg: 'Arts & Theatre', _tmGenre: 'Dance' }), 'dance');
  assert.equal(type(['Hamilton'], 'Orpheum', { _tmSeg: 'Arts & Theatre', _tmGenre: 'Theatre' }), 'theater');
  assert.equal(type(['Paw Patrol Live'], 'SAP Center', { _tmSeg: 'Miscellaneous', _tmGenre: 'Family' }), 'other');
  assert.equal(type(['Some Movie'], 'Castro Theatre', { _tmSeg: 'Film', _tmGenre: 'Drama' }), 'film');
  // TM puts symphonies and opera under Arts & Theatre: still live music.
  assert.equal(type(['SF Symphony'], 'Davies', { _tmSeg: 'Arts & Theatre', _tmGenre: 'Classical' }), 'live');
  assert.equal(type(['Carmen'], 'Opera House', { _tmSeg: 'Arts & Theatre', _tmGenre: 'Opera' }), 'live');
  assert.equal(type(['Big Band'], 'Arena', { _tmSeg: 'Music', _tmGenre: 'Rock' }), 'live');
  assert.equal(type(['Wicked'], 'Golden Gate', { _sgType: 'theater' }), 'theater');
  assert.equal(type(['A Band'], 'Golden Gate', { _sgType: 'concert' }), 'live');
});

test('EVENT_SCREEN_OFF=1 turns the screen off', () => {
  const off = loadScript({ scriptProperties: { EVENT_SCREEN_OFF: '1' } });
  assert.equal(off.inferEventType('LETTUCE ROCK DJs', ['LETTUCE ROCK DJs'], 'Kilowatt', {}), 'live');
});
