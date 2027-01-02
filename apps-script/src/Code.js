/**
 * bay_shows_builder.gs  v2.56
 *
 * CHANGES IN v2.107 (Ivy Room, VenueSites.js):
 *   - Ivy Room, from the VenuePilot calendar on its site: ticket links and ticket
 *     seller times for the shows The List has, and the shows it doesn't have.
 *   - Titles: "•" divides acts, "with" doesn't on a bill divided by "+", and
 *     "feat. members of ..." is not an act. "Winter Disco" is a club night.
 *
 * CHANGES IN v2.106 (Ashkenaz; the rest of Kuumbwa, VenueSites.js):
 *   - Ashkenaz, from the VenuePilot calendar on its site.
 *   - Kuumbwa is read from its month pages. Its API gives Apps Script only the next
 *     10 events, so v2.105 listed nothing there after January 25.
 *   - The health counts are made after repeats are dropped.
 *
 * CHANGES IN v2.105 (six venues read from their own sites, VenueSites.js):
 *   - Cafe Du Nord / Swedish American Hall, Moe's Alley, Kuumbwa Jazz, Rancho
 *     Nicasio, Guild Theatre and Sweetwater Music Hall. The List and 19hz carry
 *     only some of their shows. Raw events join the other venue sources, so the
 *     same dedupe applies. Off switch: Script Property VENUE_SITES_OFF.
 *   - A link to one of those venues' own pages is links.venue, also when the show
 *     itself came from The List. Etix and OvationTix count as ticket sellers.
 *   - Health checks count each venue by itself.
 *
 * CHANGES IN v2.104 (bands named after their leader):
 *   - When "Jim Campilongo Trio" finds nothing, the lookup tries Jim Campilongo
 *     (bandLeader_, ArtistLookup.js), on MusicBrainz and Spotify: names ending in
 *     solo, duo, trio, quartet, ..., "X & Band" and "X & the ... Quartet". The leader
 *     needs two words or more (not Alkaline Trio).
 *   - "X Band", "X Group", "X Project" and the like only suggest X (`mw`).
 *   - Saved misses with such a name get one new lookup (mbStaleMiss_).
 *
 * CHANGES IN v2.103 (no enrichment reminder email):
 *   - The email on the 1st of the month about unmapped tags and unclassified
 *     venues is gone; the to-do sheets are reviewed weekly outside this script.
 *   - Each build deletes the reminder's leftover trigger (RETIRED_TRIGGER_FNS,
 *     Schedule.js).
 *
 * CHANGES IN v2.102 (no email addresses in the public feed):
 *   - Events no longer carry `_editedBy`, `_cancelledBy` or `submittedBy`. The
 *     sender's address stays in the user changes sheet and the build log.
 *
 * CHANGES IN v2.101 (wrong MusicBrainz matches found on 2026-12-29):
 *   - "DJ X" no longer becomes X by itself: DJ Hopkins was Lightnin' Hopkins, DJ
 *     Warning was The Warning. X is only suggested (`mw`), and counts when
 *     its MusicBrainz page has the act's Spotify link.
 *   - Dotted initials and a plain word are different names: Spy is not S.P.Y,
 *     S.I.M. is not SiM (mbInitialsDiffer_).
 *   - Saved matches of both kinds are looked up again (mbNameSuspect_).
 *
 * CHANGES IN v2.100: a new MusicBrainz lookup that drops an artist's Spotify link
 *   lets the Spotify name search run again right away. It used to keep the old
 *   search date (spAt), so the artist went without for up to 30 days. Artists that
 *   already lost one are searched once more (sp2, ArtistLookup.js).
 *
 * CHANGES IN v2.99: a caps name of three or more short words (THE LOW FOG) also
 *   gets heading case (NameCase.js).
 *
 * CHANGES IN v2.98 (more streaming services):
 *   - artistLinks carry TIDAL, Deezer, Amazon Music, YouTube Music, Qobuz, Pandora,
 *     iHeart, Audiomack, Mixcloud and link pages (Linktree, DistroKid: `linkpage`).
 *     The first three were already in the cache but not sent. Ones filed under
 *     homepage or youtube move to their own key (refileArtistLinks_).
 *
 * CHANGES IN v2.97 (matches saved under another spelling):
 *   - An old miss takes over the match saved for the same act's other spelling
 *     (mbReuseMatches_): "Lemon Twigs" from "The Lemon Twigs". In the build for
 *     old misses, in the backfill for new acts too.
 *
 * CHANGES IN v2.96 (act names in caps, NameCase.js):
 *   - Names a source types in caps are shown in heading case, and small words
 *     inside a name in lower case ("Book of Love").
 *   - DICE, Ticketmaster and SeatGeek titles are split at "ft" / "feat" / "with" /
 *     "vs" only as whole words ("HEAVY LIFTER" became "HEAVY LI" and "ER").
 *
 * CHANGES IN v2.95 (MusicBrainz matching too strict, too slow):
 *   - The only same-name artist, refused for being foreign or barely tagged, is now
 *     kept as an unconfirmed match (entry and feed `mw`, the app's "MusicBrainz?")
 *     instead of "no match" (mbMaybeCandidate_). It becomes the match by itself
 *     when its MusicBrainz page links to the act's Spotify page (mbConfirmMaybes_):
 *     Kathleen Edwards, Olly James, Mr. Belt & Wezol.
 *   - "Murphys Law" also searches for "Murphy's Law" (mbPhrases_).
 *   - All misses from before this version get one new lookup (mbStaleMiss_, `mr`),
 *     searched 8 names at a time (mbPrimeSearches_). Osees was still on a Last.fm
 *     entry from November; lookups ran at ~70 a day with ~1,600 waiting.
 *   - A 503 with Retry-After is retried after that wait, up to 6 tries.
 *
 * CHANGES IN v2.94 (for the app's list of artists missing from MusicBrainz):
 *   - Misses last looked up on or before 2026-12-08 get one new lookup, after new
 *     artists (mbStaleMiss_): before v2.50 a busy MusicBrainz (503) was saved as
 *     "no match". Niall Horan and Simple Minds were stuck that way.
 *   - A lookup that finds no MusicBrainz artist keeps the Spotify / Apple Music link
 *     an earlier name search found (mbKeepNameSearchLinks_). It used to drop them.
 *   - artistLinks `np`: the act still waits for a (new) lookup.
 *   - Registry column N "Size" (S, M, L, XL) -> feed `vs` on the venue's shows.
 *
 * CHANGES IN v2.93 (links left over from a wrong MusicBrainz match):
 *   - A MusicBrainz link or "wrong artist" set in Fix links takes the old match's
 *     links and tags out of the very next build, not only after a backfill has
 *     pinned the new artist (mbDropReplaced_, ArtistLookup.js). Lucrecia kept the
 *     other Lucrecia's Spotify, website and Discogs.
 *   - The Spotify name search can't bring back the replaced artist's link (notSp).
 *
 * CHANGES IN v2.92 (ticket times, follow-up to v2.88):
 *   - Two sellers with different times for one List show no longer leave a second
 *     listing (Hip Abduction at the Castro: Ticketmaster 8pm, Eventim 6pm). Only
 *     two times from the SAME seller mean an early and a late show.
 *   - A seller's start within 5 minutes of the listed one changes nothing
 *     (Ticketmaster's 8:01pm for an 8pm show).
 *
 * CHANGES IN v2.91 (no nightly Apple Music searches):
 *   - Apple refused every search from here and from the Worker (none answered
 *     between 2026-12-21 and 12-25, v2.75's waits included), so backfillMusicBrainz
 *     skips them. The app looks the link up from the artist page instead (PWA
 *     v19.99). Script Property APPLE_LOOKUP_ON=1 brings the searches back.
 *
 * CHANGES IN v2.90 (sold out, set by hand):
 *   - The app's edit form (PWA v19.97) sends so = yes/no, kept in a new last column
 *     of bay_shows_user_changes (the header is added on the first such edit). It sets
 *     or clears the SOLD OUT badge. Applied after ticketTrack_, so it is never taken
 *     for a change at the source: it sends no alert, and if the source sells out or
 *     gets tickets back after the edit, the source wins.
 *
 * CHANGES IN v2.89 (live shows that only 19hz lists):
 *   - Such a show carries lv:1, and the app lists it under Shows instead of Club,
 *     when 19hz gives it only non-electronic genres and 2+ of its acts have their
 *     own genre, none electronic (liveActsOn19hz_ in EventTypes.js).
 *
 * CHANGES IN v2.88 (start and end times):
 *   - A listing dropped as a copy passes its times to the kept one where that has
 *     none (copyTimes_): The List had Earth, Wind & Fire untimed, and only
 *     Ticketmaster's link was kept, not its 7pm. 19hz's end times carry over too.
 *   - parseRlTimes: "$5 noon" was read as "5noon" and "$30.87 noon/1pm" as "87noon";
 *     impossible hours ("30pm") are dropped; doors listed after the show are swapped.
 *   - End times on The List ("9pm til 1am") were parsed but never used.
 *   - Eventim's 00:00 is a placeholder, not a midnight show.
 *   - The ticket seller's start beats The List's and 19hz's (Darin: it's what people
 *     paying see). Sellers list the show time, not doors: 140 of 144 Eventim shows
 *     already agreed with The List (2026-12-25). SeatGeek (resale) doesn't count.
 *     A List show and its only ticket listing match up to 4 h apart, not 90 min.
 *   - _meta.time_diffs: up to 40 shows whose start the ticket seller changed.
 *
 * CHANGES IN v2.87 (movie nights):
 *   - Ticketmaster writes "MOVIE NIGHT KILL BILL 1" with no colon, so v2.84's film
 *     rule missed it. Any title that goes on after "Movie Night" is now film.
 *
 * CHANGES IN v2.86 (subgenre filter):
 *   - Feed taxonomy.tagSub {tag: subgenre} for the tags on current shows, so the
 *     app's House filter finds "tech house" (feedTagSubgenres_ in MbGenres.js).
 *
 * CHANGES IN v2.85 (missing Eventim links):
 *   - HopMonk Sebastopol, HopMonk Novato and Felton Music Hall added to
 *     EVENTIM_VENUES. The List writes both HopMonks as "Hopmonk" with a town, so
 *     they were one venue at the Novato address; they are now two (venueInTown_
 *     in VenueNames.js). Ids and first-seen stamps don't move.
 *   - More Eventim names match The List's: "The F16s" / "F16S", "Gibby Haynes:
 *     Butthole Surfer Mania" / "Gibby Haynes", "Act (note)" / "Act", and
 *     one-letter typos in long names (Dedupe.js).
 *   - Eventim comedy, theater and other non-music shows still aren't listed, but
 *     one that The List has gets its ticket link (_linkOnly).
 *   - Multi-day passes are merged after single nights, as for Ticketmaster.
 *
 * CHANGES IN v2.84 (cleanup after v2.83):
 *   - The List's "Shoreline Amphitheater Mountain View" matches Ticketmaster's
 *     Shoreline listing (DEDUPE_VENUE_ALIASES), so those shows aren't doubled.
 *   - A Ticketmaster event whose only act is a placeholder ("Movie") is listed
 *     by its event name ("Movie Night: Kill Bill 1"), and "Movie Night:" titles
 *     are typed as film, so they go to Bay Other.
 *
 * CHANGES IN v2.83 (missing ticket links):
 *   - The Fillmore, The Independent (sold on TicketWeb, which Ticketmaster's API
 *     carries) and Uptown Theater Napa added to TM_VENUES. Their shows came from
 *     The List, which has no ticket links. A show on both now gets the link; one
 *     only on Ticketmaster is listed too.
 *   - Ticketmaster is asked for a year of shows, not 180 days (TM_DAYS_AHEAD):
 *     the Greek's summer shows were past the cutoff, so they had no link.
 *   - Multi-show tickets ("2-Day Ticket") are merged after single nights, so the
 *     night's own link wins.
 *
 * CHANGES IN v2.82 (one genre control in the app):
 *   - Feed taxonomy.mbTop {genre: [MusicBrainz genre]}: sheet tags with a genre
 *     but no subgenre (electronic, latin), so the app's Set genre offers them too.
 *
 * CHANGES IN v2.81 (venue default genre):
 *   - A show whose genre is only its venue's default carries gv:1, and every
 *     show carries that default as vg (sent once per venue in feed v2). The
 *     venue page shows it by the venue's name instead of on each such show.
 *
 * CHANGES IN v2.80 (artist page subgenres):
 *   - artistLinks `gs` now carries each act's own subgenres (artistOwnSubgenres_),
 *     not only hand-set ones. The artist page showed its first show's, so an
 *     opener got the headliner's (Touche Amore under Poison The Well).
 *
 * CHANGES IN v2.79 (Pop genre, old genre names):
 *   - Pop is a top-level genre (bay_shows_taxonomy sheet); this adds its color.
 *   - Venue defaults and name keywords still used pre-v2 genre names (Techno,
 *     Pop/EDM, Ambient/Classical), which the app shows as "Other". They now
 *     become the current names (currentGenreNames_).
 *
 * CHANGES IN v2.78 (build hours in the feed):
 *   - _meta.build_hours tells the app when builds run, so it can show the next
 *     update and look for it then. buildHoursForFeed_ (Schedule.js).
 *
 * CHANGES IN v2.77 (change log Doc):
 *   - PublicDocs.js: v2.76 updated the guide but not the change log, most likely
 *     because that Doc ends in a bullet. /exec?docs=sync now says what failed.
 *
 * CHANGES IN v2.76 (public user guide and change log):
 *   - PublicDocs.js copies docs/USER_GUIDE.md and docs/CHANGELOG.md from main into
 *     two link-shared Google Docs, after each build and on /exec?docs=sync.
 *
 * CHANGES IN v2.75 (Apple Music: wait out a 429 instead of stopping):
 *   - The Worker route (v2.66) got "429 from iTunes Search (rate limit) via
 *     Worker": Cloudflare's shared servers hit Apple's limit too, and only 13
 *     links landed in two days. A 429 now waits (Retry-After up to 60 s, else
 *     20 s then 40 s) and the run goes on; the third refusal stops it. Waits
 *     come out of the backfill's 330 s cap, so trigger runtime per run doesn't
 *     grow past it. 403 still stops at once.
 *
 * CHANGES IN v2.74 (a bare "band" is not an act):
 *   - Yoshi's "DJ Quik with band" listed "Band" as an act, which was looked up as
 *     The Band (links, genre, similar artists). Yoshi's billings drop it, and a
 *     bare role ("band", "DJ", "special guest", "TBA") is never looked up; old
 *     matches for one are removed. isBareRole_ (ArtistLookup.js).
 *
 * CHANGES IN v2.73 (similar artists, soonest shows first):
 *   - The ListenBrainz lookups went alphabetically, so at first the app only had
 *     similar artists starting with a digit, A or B. Artists not asked about yet
 *     still go first, now ordered by their next show, and a run gets 120 s
 *     instead of 60 until each has been asked about once. Similar.js.
 *
 * CHANGES IN v2.72 (two kinds of "hardcore"):
 *   - 19hz's bare "hardcore" tag means rave hardcore, but the taxonomy files the
 *     word under Punk/HC, so raves were labeled and filtered as punk shows. It now
 *     becomes "hard dance" (Electronic); punk keeps "hardcore". The show's other
 *     tags, then the acts' own genres, decide. splitHardcoreTags_
 *     (ArtistLookup.js). Artists tagged gabber, hardstyle etc. likewise.
 *
 * CHANGES IN v2.71 (event type set in the app):
 *   - The app's edit and add forms (PWA v19.68) send et. It goes in a new last
 *     column of bay_shows_user_changes (the header is added on the first write) and
 *     beats inferEventType; etSet in the feed tells the app a person chose it.
 *   - New types 'theater' and 'dance', also from ticket sellers (EventTypes.js).
 *
 * CHANGES IN v2.70 (no duplicate adds):
 *   - The app (PWA v19.65) sends an added show in the background and retries, so
 *     it now picks the show's id (uc-add-<date>-<8 hex>). doPost keeps that id and
 *     appendUserChange doesn't add a second row for it, under the script lock.
 *
 * CHANGES IN v2.69 (Last.fm genres only with a MusicBrainz tie):
 *   - Darin chose "Refine it". A Last.fm match now counts only when Last.fm gives
 *     the artist's MusicBrainz id: with no MB match the entry becomes that MB
 *     artist (lastfmViaMb_: MB tags and links, Last.fm tags only if MB has none);
 *     an untagged MB match takes Last.fm tags only if Last.fm names the same MB
 *     id. Before, ~half of the 61 Last.fm-only genres were strangers' tags
 *     (Philadelphia Flyers -> Electronic, Johnny Steele -> Classical).
 *   - Entries whose tags came from Last.fm before this (lastfmRecheck_: _src or
 *     Last.fm's 8,7,6... tag counts) are looked up once more; new entries carry
 *     lfm2: 1.
 *
 * CHANGES IN v2.68 (two edits of one show):
 *   - Rows in bay_shows_user_changes that edit the same show are joined field by
 *     field, later row wins. Before, the last row replaced the others, so a time
 *     edit (PWA v19.61 sends them) would have dropped an earlier lineup edit.
 *
 * CHANGES IN v2.67 (similar artists):
 *   - backfillMusicBrainz spends up to its first 60 s asking ListenBrainz which
 *     artists are played alongside each listed one, keeps the answers in Drive
 *     (bay_shows_similar) and pushes them to the Worker (/feed?part=similar) for
 *     the app's "similar" suggestions. Similar.js. Off: SIMILAR_OFF = 1.
 *
 * CHANGES IN v2.66 (Apple Music lookups through the Worker):
 *   - iTunes Search answered Apps Script's shared Google servers with 403 after
 *     a few searches (log 2026-12-21: "403 from iTunes Search (rate limit)"),
 *     so only 16 Apple links were added on the first day. With FEED_PUSH_SECRET
 *     set, appleSearchArtist_ now asks the Worker's GET /itunes (same secret),
 *     which runs the same fixed query from Cloudflare. A Worker 401/404/503
 *     stops the run with its own log line.
 *
 * CHANGES IN v2.65 (same-time duplicates, from the shadow trial):
 *   - A venue-source listing (TM, SG, Eventbrite, DICE, Eventim, venue sites) now
 *     merges into a 19hz one-off at the same venue with exactly the same start
 *     time even when they share no act name (19hz lists the lineup, the venue the
 *     party name). 24 of 24 such pairs in the 2-week shadow log were the same
 *     show. Only when one 19hz listing fits; each takes at most one venue listing.
 *     Same aka / ticket link / first-seen carry as other merges. Off with Script
 *     Property DEDUPE_SAME_TIME_OFF = 1. The shadow log keeps running for the
 *     other cases (The List, same source, 19hz weekly, near times).
 *
 * CHANGES IN v2.64 (MusicBrainz links from Fix links):
 *   - A MusicBrainz link set in the app's Fix links re-points the artist's MB
 *     cache entry on the next backfill (tags, genre, url-rels from that MB
 *     artist) and pins it (pin: mbid) so the name lookup and recheck leave it
 *     alone. "Wrong artist" with no MB link pins an empty entry, so the wrong
 *     match's tags stop setting the genre. Removing the fix unpins and
 *     re-looks the name up. mbPinFromAppFixes_ (ArtistLookup.js).
 *
 * CHANGES IN v2.63 (genre set by hand in the app):
 *   - Fix links records in bay_shows_artist_fixes.json can carry g (genre) and
 *     s (up to 3 subgenres) from the artist page's "Set genre" (PWA v19.48).
 *     applyAppLinkFixes_ puts g over the overrides sheet's Artists genre, so it
 *     wins in inferGenres like column C; works for artists with no MusicBrainz
 *     match. A show whose genre came from such an act gets its subgenres first
 *     (overrideSubgenres_), and artistLinks carry them as `gs`.
 *   - Unconfirmed lookup matches (`mw`) stay held back unless an override sets
 *     links; an override row with only a genre or tags no longer releases them.
 *
 * CHANGES IN v2.62 (more builds a day):
 *   - buildBayShows runs at 4, 8, 11 AM and 2, 5, 8 PM Pacific (Script Property
 *     BUILD_HOURS; "off" = manage triggers by hand). ensureBuildSchedule_
 *     (Schedule.js) installs the triggers after each build and removes the old
 *     hand-made daily one. setupBuildSchedule() applies a change right away.
 *   - Trigger runtime budget: triggered builds and backfills log their run time
 *     per Pacific day (TRIGGER_RUNTIME); past RUNTIME_BUDGET_MIN (default 75 of
 *     the 90 min/day quota) later builds that day are skipped. Monday health
 *     email shows the week's peak. showTriggerRuntime() logs it.
 *   - Dedupe shadow sheet: "Builds" now counts days seen (at most +1 a day), so
 *     more builds don't inflate it.
 *
 * CHANGES IN v2.61 (shorter venue names):
 *   - "Deluxe, 1511 Haight Street" is listed as "Deluxe" when the registry has
 *     no Display Name for it (venueNameWithoutAddress_, VenueNames.js). The
 *     address stays on the show. Not when the short name is already a
 *     different place in this build. 14 venues on the 12-20 feed.
 *
 * CHANGES IN v2.60 (Apple Music links):
 *   - backfillMusicBrainz looks up Apple Music after Spotify with the free
 *     iTunes Search API (appleEnrichEntry_, ArtistLookup.js): one exact
 *     same-name artist or nothing, 3.2 s apart, 25 per run, 250 per day. 776
 *     of 3,130 upcoming artists had an Apple link (MusicBrainz only) on 12-20.
 *     Off: Script Property APPLE_LOOKUP_OFF=1.
 *
 * CHANGES IN v2.59 (DJ openers no longer set a bill's genre):
 *   - Band bills with a "dj X" support act (mostly foopee) got genre House from
 *     the "dj " name keyword when the headliner had no lookup genre. In the
 *     name-keyword tier DJ acts now count only when every act is a DJ, so
 *     those bills fall through to the venue's genre (inferGenres).
 *   - Artist-name keywords match whole words: "Swingin' Utters" was Jazz/Soul
 *     (swing), "Patriot" trio, "Operator" opera (classifyByArtistName).
 *
 * CHANGES IN v2.58 (non-live-music screen, 2026-12-20 audit):
 *   - DJ nights, ballet, film screenings, ice shows, wrestling and -oke
 *     karaoke nights from venue scrapers were typed 'live' and listed on Bay
 *     Shows. screenEventType_ (EventTypes.js) now types them from the ticket
 *     seller's category (Ticketmaster segment/genre, SeatGeek taxonomy) and
 *     per-act title rules, so they move to Bay Club ('dj') or Bay Other.
 *     ~47 of 1,390 Bay Shows events moved on the 12-20 feed, none wrongly.
 *     Off: Script Property EVENT_SCREEN_OFF=1.
 *
 * CHANGES IN v2.57 (artist links, 2026-12-20 audit: 62% linked, 54% Spotify):
 *   - Links fixed in the app's artist page (PWA v19.42 "Fix links", owner only)
 *     are read from bay_shows_artist_fixes.json in the owner's Drive and go on
 *     top of the overrides sheet (applyAppLinkFixes_, ArtistLookup.js).
 *   - Unconfirmed lookup matches (only MusicBrainz / Discogs / Last.fm links, no
 *     tags) are held back from artistLinks; their MBID goes out as `mw` so the
 *     page can offer it (weakLookupLinks_). ~91 such links, mostly 19hz DJs and
 *     sports teams given same-name acts. The lookup cache is unchanged.
 *
 * CHANGES IN v2.56:
 *   - Feed taxonomy.mb {subgenre: [MusicBrainz genre]}: the Tag Mapping sheet's
 *     tags that are MB genres (list cached weekly in bay_shows_mb_genres), for
 *     the app's "Tag on MusicBrainz" pill picker (MbGenres.js).
 *   - Subgenre chips use the Tag Mapping sheet over TAG_TO_SUBGENRE, and skip a
 *     subgenre whose top genre isn't the show's.
 *
 * CHANGES IN v2.55:
 *   - Weekly tag refresh: MB-matched artists with no tags are re-read in the
 *     batched id search (40 per call, max 5 calls per backfill run) every 7
 *     days, so tags added on MusicBrainz show up within about a week (was the
 *     30-day full re-lookup). Entry field tagAt; log line "tags: ...".
 *
 * CHANGES IN v2.54 (wrong show genres: Godstomper and Sweat bills read Hip-Hop):
 *   - A short one-word name matching only an MB alias is refused even for a
 *     well-tagged artist ("Big" -> The Notorious B.I.G.). Lookup version 4; the
 *     batched recheck redoes such entries ("short alias").
 *   - Bill genre: when the headliner has no genre, a single opener no longer
 *     decides it ("POS" -> P.O.S made a grindcore bill Hip-Hop). An opener's
 *     genre counts if 2+ acts share it or it is the venue's genre; otherwise
 *     the venue genre is used.
 *   - Subgenre chip: from the act that gave the show its genre, and whole-word
 *     tag matching (substring matching made "rock" -> Reggae/Dancehall via
 *     "lovers rock" and "pop" -> R&B/Soul via "pop soul").
 *
 * CHANGES IN v2.53:
 *   - Weak same-name matches are refused (mbWeakMatch_): no Bay Area mention,
 *     under 3 MB tag votes, and alias-only, non-US, or no country/area on a
 *     1-2 word name. The v2.52 recheck correctly dropped containment matches
 *     but then took foreign homonyms ("Big Boy" at 924 Gilman -> Puerto Rican
 *     reggaeton, "Meadow" -> Norwegian jazz trio). Lookup version 3: v2 entries
 *     are rechecked (batched); v2.50+ picks failing the rule are looked up again.
 *   - Spotify: 1 s between searches, 40 per run, 200 per Pacific day
 *     (SPOTIFY_DAY_COUNT); a long Retry-After now pauses Spotify for that long
 *     across runs (SPOTIFY_PAUSED_UNTIL). The first evening got Retry-After 81039 s.
 *   - Recheck log lines give the real reason (different name / weak match /
 *     v2.50 tie-break pick).
 *
 * CHANGES IN v2.52:
 *   - backfillMusicBrainz runs the batched name check before new lookups and
 *     relinks. Relinks (~5 s each) used the whole budget and left 836 entries
 *     unchecked for several runs.
 *
 * CHANGES IN v2.51 (artist lookup follow-up, after the first v2.50 backfill
 * finished 12 of 3,148 rechecks in a run and swapped two right artists):
 *   - Recheck = one MB search per 40 cached ids (arid:(a OR b ...)) checking the
 *     name; only a different name costs a full lookup. A kept same-name match
 *     is not re-ranked.
 *   - Same-name ties: only artists within 3 points of the best MB score count;
 *     a Bay Area / Northern California mention wins, else MB's order. v2.50's
 *     California/US preference picked a Sacramento death metal "Kuru" over the
 *     hyperpop kuru on the Castro bill. Entries v2.50 picked that way (conf
 *     'tie') are looked up again. Digit-only names ("11") are skipped.
 *   - Backfill reads artists from the built feed instead of fetching every
 *     source (~70 s); MB retries wait 2 s / 5 s (was 2.5/6/12 s) and the run
 *     stops calling MB after 6 failed calls in a row.
 *
 * CHANGES IN v2.50 (artist lookup accuracy; ArtistLookup.js):
 *   - MusicBrainz: 503s retried with backoff; a failed links fetch is retried on
 *     the next backfill (was dropped for 90 days). Matches need the same name
 *     (or an MB alias); same-name artists prefer Bay Area/California/US. Event
 *     titles ("X w/ Y", "presents:", b2b) are not looked up. Entries from before
 *     v2.50 are rechecked (search only; replaced if another artist wins).
 *     Last.fm autocorrect must keep the name.
 *   - Optional Spotify search (Script Properties SPOTIFY_CLIENT_ID and
 *     SPOTIFY_CLIENT_SECRET) adds a Spotify link when exactly one artist on
 *     Spotify has the name. QUOTA_EXCEEDED pauses it 24 h; 403 stops the run.
 *   - Genres: tags map by whole words (no more "american" -> Folk, "uk" ->
 *     Bass Music); a bill takes the headliner's genre plus any genre two acts
 *     share (was every act's); lookup tags now beat name keywords; venue
 *     registry genre is the last fallback. Feed artistLinks carry each artist's
 *     own genre as `g` for the artist page.
 *   - bay_shows_overrides > Artists column D links are used (JSON, plain URLs,
 *     or "none" to hide wrong-artist links). Rows match accented names.
 *
 * CHANGES IN v2.49:
 *   - Eventbrite shows away from the organizer's home venue get Eventbrite's own
 *     venue coordinates and maps link (15Utah's San Jose "WAREHOUSE" shows had
 *     no pin and a maps link to 15 Utah St SF). Registry coordinates still win.
 *
 * CHANGES IN v2.48:
 *   - The daily digest leaves out shows already sent as their own push alert
 *     (same change, same timestamp; PUSH_SENT_LOG), with one "Already sent as
 *     alerts" line. Pushes now run before the digest. Off: FOLLOW_DIGEST_KEEP_PUSHED = 1.
 *
 * CHANGES IN v2.47:
 *   - Push alerts honor the app's per-kind choices (♥ Following > Push alerts:
 *     new shows, sold out, tickets back, price drops), read from
 *     bay_shows_push_prefs.json in the owner's Drive at send time (Push.js).
 *     Kinds that are off are dropped, not held.
 *
 * CHANGES IN v2.46:
 *   - Push alerts for ticket changes (Push.js): a starred show, or one with a
 *     followed artist, that sells out, gets tickets back, or drops in price
 *     alerts the owner's devices after the build that saw it (same cutoff,
 *     quiet hours and retry as new-show alerts). Price rises stay email-only.
 *     Off: TICKET_PUSH_OFF = 1. testTicketPushAlert().
 *
 * CHANGES IN v2.45:
 *   - Push alerts (Push.js): after each build, shows first seen this build for
 *     an artist followed in the app go to the owner's devices as web push
 *     notifications, via the bay-shows-auth Worker (/push/send, auth
 *     FEED_PUSH_SECRET). Quiet hours 22-8 PT hold them until the next build
 *     after (PUSH_QUIET_HOURS). Off: PUSH_ALERTS_OFF = 1. testPushAlert().
 *
 * CHANGES IN v2.44:
 *   - One name per venue (VenueNames.js). Registry column M "Display Name": shows
 *     matched to a row with one are filed under it, so "Castro" / "Castro Theatre"
 *     or "Warriors Stadium" / "Chase Center" become one venue on the venue page,
 *     follows, map and digest. Ids and meta keys don't move. Feed carries
 *     venueAliases for the app's follow migration. Registry matching gains guards
 *     ("the" no longer matches Herbst Theatre, "554 Fillmore St" no longer gets
 *     The Fillmore's address). Off with Script Property VENUE_NAMES_OFF = 1.
 *
 * CHANGES IN v2.43:
 *   - Weekly source health email (WeeklyHealth.js). Each build adds its counts to
 *     a per-day history (Script Property SOURCE_TRENDS, 4 weeks). Mondays at 8 AM
 *     Pacific, its own trigger emails each source's typical daily count for each
 *     of the last 4 weeks against its usual level, flagging a week under 75% of
 *     usual, a jump over 150%, or a 4-week slide, plus days with no build. The
 *     build installs the trigger. Off with Script Property WEEKLY_HEALTH_OFF = 1.
 *
 * CHANGES IN v2.42:
 *   - Time zone audit (after the v2.41 Yoshi's bug). Ticketmaster, Eventbrite and
 *     SeatGeek queries now start at Pacific midnight: TM started at "now" (a show
 *     already under way fell out of the next build) and EB/SG at UTC midnight
 *     (after 4-5pm Pacific, that skipped the rest of today). Community-add
 *     date/time cells are read in the sheet's own time zone. Tests run in both
 *     UTC and Pacific time.
 *
 * CHANGES IN v2.41:
 *   - Yoshi's (moved to Yoshis.js): multi-night runs were listed one day early
 *     and lost their last night (UTC date parsed, read back in Pacific time). Run
 *     nights, show times and per-night sold-out now come from each run's detail
 *     page, so residencies list their real nights. "Artist: Show Name" keeps the
 *     artist; "show ticket not included" add-ons are skipped.
 *
 * CHANGES IN v2.40:
 *   - Shadow log for a duplicate rule that is NOT applied (DedupeShadow.js):
 *     "same venue, same time, no shared names". After each build, pairs of kept
 *     shows it would merge go to the Google Sheet bay_shows_dedupe_shadow, one
 *     row per pair across builds (First seen / Last seen / Builds), with Verdict
 *     and Notes columns to fill in by hand. Nothing is merged. Off with Script
 *     Property DEDUPE_SHADOW_OFF = 1.
 *
 * CHANGES IN v2.39:
 *   - Sold-out flags reach the feed (Tickets.js): classifyEvent used to write
 *     so:false for every show. Now The List's "(sold out)", DICE / Eventbrite /
 *     Eventim / Yoshi's flags and 19hz titles set it, and a duplicate copy that
 *     mergeEvents drops passes its flag to the listing it keeps.
 *   - Each show's meta entry tracks sold-out and price changes (tk); the feed gets
 *     sot (sold out at), ra (available again at), pp + pt (previous price, changed
 *     at). Meta is now saved after classification.
 *   - The daily digest (Digest.js) also lists sold-out / available-again / price
 *     changes for starred shows and followed artists and venues.
 *
 * CHANGES IN v2.38:
 *   - Shows whose venue has no registry coordinates get them from Apps Script's
 *     Google geocoder (Geocode.js), cached per venue in bay_shows_geocode_cache.json,
 *     at most 40 new lookups a build, placeholder names (TBA, warehouse) skipped,
 *     areas (city, neighborhood, street) refused. Those events carry geo: 1.
 *     Registry coordinates still win. Off with Script Property GEOCODE_OFF = 1.
 *
 * CHANGES IN v2.37:
 *   - extractVenueGaps / extractTaxonomyGaps no longer crash when run by their own
 *     time-based triggers: the trigger's event object was taken as the events array.
 *
 * CHANGES IN v2.36:
 *   - Duplicate matching (Dedupe.js, mergeEvents): listings are also merged when
 *     their venues match after dropping "the" / theater-theatre / nicknames and
 *     they share an act name (full name sets, promoter prefixes and "presents"
 *     tails ignored), with start times within 90 min. 19hz recurring placeholders
 *     give way to the one-off listing of the same show. The whole-venue rule for
 *     The List is unchanged. Dropped copies pass on their ticket link, their id
 *     (feed `aka`, for clients to move stars / hides / calendar entries) and an
 *     earlier first-seen stamp. Ids and meta keys are built as before.
 *   - assignEventIds freezes each show's id in its meta entry (meta.events[k].id),
 *     so the "--<act>" tiebreaker no longer comes and goes with venue-mates.
 *
 * CHANGES IN v2.35:
 *   - Follow digest (Digest.js): after each build, at most once per Pacific day,
 *     emails the script owner the shows first seen since the last digest by
 *     artists/venues followed in the app (bay_shows_follows.json in the owner's
 *     Drive). Off with Script Property FOLLOW_DIGEST_OFF = 1. testFollowDigest()
 *     sends a preview of all upcoming followed shows.
 *
 * CHANGES IN v2.34:
 *   - Events carry `fs`, the ISO time of the build that first saw them (stored in
 *     bay_shows_meta), for the PWA's "new since last visit". Entries made before
 *     v2.34 have no fs and are never shown as new. If the meta doc loads empty
 *     while the build has events (missing or unparseable doc), new entries get no
 *     fs, so a lost meta doc can't flag the whole feed as new.
 *   - Meta entries record `ls` (last build that saw them) and are pruned on it.
 *     Before, pruning used dm/da, so a show listed unchanged for 60+ days (long
 *     announcement lead) was pruned and re-added with a fresh da.
 *
 * CHANGES IN v2.33:
 *   - Edge push trims FEED_PUSH_SECRET and logs a hint on 401 (secrets differ)
 *     or 503 (Worker secret not set).
 *
 * CHANGES IN v2.32:
 *   - Edge copy: after writing the v2 docs, the build PUTs them to the
 *     bay-shows-auth Cloudflare Worker (/feed), which serves them from KV in
 *     ~100 ms instead of doGet's ~2.5 s. Needs Script Property FEED_PUSH_SECRET
 *     (same value as the Worker secret). Push health is reported as source
 *     "edge" in build health alerts. pushFeedToEdge() re-pushes by hand.
 *   - The build start log line reads BUILD_VERSION instead of a stale literal.
 *
 * CHANGES IN v2.31:
 *   - Feed v2 (FeedV2.js): each build also writes bay_shows_feed_v2 (compact
 *     events + venue table, no artist links) and bay_shows_artist_links. doGet
 *     serves them for ?v=2 and ?part=links, falling back to the legacy feed if
 *     they're missing. A plain /exec request still returns the legacy feed
 *     unchanged, so PWA clients that haven't updated keep working.
 *
 * CHANGES IN v2.30:
 *   - Eventbrite: dropped Noise Pop and Hesher's Pizza (dead on EB). New optional
 *     org.season window; New Music Bay Area, LakeFest, YBG Festival, Rebel Soul and
 *     Flossin for Smiles are skipped off-season. fetchEventbrite logs off-season
 *     skips and in-season zero orgs on separate lines.
 *
 * CHANGES IN v2.29:
 *   Build health alerts (Health.js): after each build, per-source counts are
 *   compared with the median of the last 7 runs (Script Property BUILD_HEALTH).
 *   A source at 0, a source below 50% of a baseline of 20+, a disabled API
 *   source, or an aborted build emails the trigger owner (or Script Property
 *   ALERT_EMAIL). Deduped: one email per change, daily repeat, all-clear on
 *   recovery. Fixed the 'Parsed ...' log line dropping its sjz count.
 *   parseDiceVenueHtml split out of fetchDiceVenue so tests can run it on saved pages.
 *   The List events from foopee are labeled s:"foopee" (was "riotlist"); riotlist
 *   fallback events keep s:"riotlist". Event ids are unchanged ("riotlist-..." prefix).
 *   Regions: a city that matches no REGION_MAP entry is now "Out of Area" instead
 *   of SF (Tahoe/Olympic Valley); Monte Rio/Guerneville -> North Bay, Atwater/
 *   Merced -> Central Valley. Blank city still defaults to SF.
 *   DICE links: venue-page events have no perm_name, so every lk was the bare
 *   "https://dice.fm/event/". Now uses the event id (dice.fm/event/<id> is what
 *   DICE's own venue page links to). Found by the new fixture tests.
 *
 * CHANGES IN v2.28:
 *   - buildBayShows() refreshes bay_shows_venues_todo and bay_shows_taxonomy_todo
 *     from the build's in-memory events after the feed is written. If the build
 *     already ran past 4 min, the refresh moves to a one-shot trigger instead.
 *     refreshTodoSheets() runs both by hand. Taxonomy gaps write in one batch.
 *   - The feed now carries taxonomy {tops, subgenresByTop, colors} and
 *     regions [{id, count}] so index.html stops hardcoding those lists.
 *   - fetchDiceVenue() reads only DICE's "upcoming" section. Crybaby and
 *     Continental Club have nothing on sale on DICE, so the old code parsed their
 *     past events and dropped them all. Continental Club corrected to Oakland.
 *     Sold-out flag now matches DICE's 'sold-out' status.
 *   - probeDiceVenues(): manual diagnostic, logs each DICE venue's sections.
 *
 * CHANGES IN v2.27:
 *   - The List now comes from foopee.com (fetchFoopee/parseFoopeeByDate);
 *     riotlist.com is Cloudflare-challenged and is only a fallback.
 *   - testFoopee(): manual parser check.
 *
 * CHANGES IN v2.26:
 *   - parseParamount(): rewritten for the current carbonhouse markup (keys on
 *     /events/detail/ links and "Mon. D | YYYY" dates, not <article class="event">).
 *   - fetchUrl(): logs Cloudflare managed challenges explicitly (riotlist.com/sf).
 *   - probeListSources(): new manual diagnostic for riotlist / The List candidates.
 *
 * CHANGES IN v2.22 vs v2.21:
 *   - fetchUrl(): upgraded User-Agent to full Chrome desktop string (riotlist.com
 *     and other sites were rejecting the minimal v2.21 UA). Added body-snippet
 *     logging on non-200 responses to aid future failure diagnosis.
 *   - buildBayShows(): removed all MusicBrainz enrichment calls
 *     (enrichCommunityArtists, enrichEbArtists, enrichWithMusicBrainz, saveMbCache).
 *     The build now READS mbCache for genre inference only — no HTTP lookups.
 *     Added explicit fetch-result logging line showing byte counts or FAIL for
 *     rl/hz/yoshis/paramount. This cuts build time from ~3-4 min to ~90-140s,
 *     eliminating the "Exceeded maximum execution time" failures.
 *   - backfillMusicBrainz(): expanded to collect artists from ALL sources
 *     (TM, SG, EB, Eventim) in addition to RL + 19hz. Designed to run every
 *     4 hours via setupBackfillTrigger().
 *   - setupBackfillTrigger(): new helper — installs backfillMusicBrainz() on a
 *     4-hour trigger, replacing the old daily backfill + runBackfillStep system.
 *     Run once manually after deploying.
 *   - clearRecurringStore(): new helper — clears old-format recurring store
 *     entries. Run once after deploying v2.22, then run buildBayShows() to
 *     repopulate from live 19hz data.
 *   - parseRiotlist() + parseRiotlistDate(): restored to v2.20 working versions.
 *     v2.21 had regressed to an old <h2>+<tr>/<td> table parser; the site uses
 *     <ul class="day">/<ul class="show"> list structure.
 *   - parseYoshis(): restored to v2.20 working version. v2.21 had regressed to
 *     looking for class="event-card" anchors; the site uses <li>+<strong> M.D
 *     date format with /events/buy-tickets/ links.
 *   - parse19hz() + normalizeTime() + parse19hzRecurring(): restored to v2.20
 *     working versions. v2.21 had regressed parse19hzRecurring to a per-row
 *     calling convention; v2.20 correctly passes full HTML to a separate scan.
 *     New recurring format: _recurPattern:{dow,ordinal} with stable _recurKey.
 *   - updateRecurringStore() + expandRecurring(): updated to support the new
 *     recurring schema from parse19hzRecurring. Both functions remain backward-
 *     compatible with old store entries (freq+dow string format).
 *
 * TRIGGER SETUP AFTER DEPLOYING:
 *   1. Run clearRecurringStore() once
 *   2. Run setupBackfillTrigger() once (installs 4-hour backfill trigger,
 *      removes old backfill/runBackfillStep triggers)
 *   3. Verify buildBayShows() completes in < 2 minutes
 *
 * TRIGGERS:
 *   buildBayShows()       — daily, 4–5am PT (unchanged)
 *   backfillMusicBrainz() — every 4 hours (new; replaces daily backfill)
 *
 * OUTPUT DOCS:     bay_shows_merged         (Drive plain-text file)
 *                  bay_shows_venues_meta    (Google Doc)
 *                  bay_shows_taxonomy_json  (Google Doc)
 * WEB APP:         doGet() serves bay_shows_merged as CORS-friendly JSON.
 *                  doPost() accepts type=add/edit/cancel from PWA.
 * FOLDER:          16YVv0YDlsrH5yG-j-dV1IPS7PKm_MGei
 */

// ─── Config ───────────────────────────────────────────────────────────────────

// API keys live in Script Properties (Project Settings > Script properties), never in source:
// this file is mirrored to a public GitHub repo. A missing key disables that source.
const SCRIPT_SECRETS_ = PropertiesService.getScriptProperties().getProperties();

const BUILD_VERSION     = 'v2.107';   // bump with the CHANGES header above
const FOLDER_ID         = '16YVv0YDlsrH5yG-j-dV1IPS7PKm_MGei';
const OUTPUT_DOC_NAME   = 'bay_shows_merged';
const OUTPUT_FILE_ID    = '';
const META_DOC_NAME     = 'bay_shows_meta';
const MB_CACHE_DOC_NAME = 'bay_shows_mb_cache';
const VENUE_SHEET_NAME  = 'bay_shows_venues';
const RECURRING_DOC_NAME = 'bay_shows_recurring';
const RECURRING_WEEKS_AHEAD = 8;
const VENUE_GAP_SHEET_NAME   = 'bay_shows_venues_todo';
const TAXONOMY_GAP_SHEET_NAME = 'bay_shows_taxonomy_todo';
const OVERRIDES_SHEET_NAME   = 'bay_shows_overrides';
const TAXONOMY_SHEET_NAME    = 'bay_shows_taxonomy';
const TAXONOMY_JSON_DOC_NAME = 'bay_shows_taxonomy_json';
const VENUES_META_DOC_NAME   = 'bay_shows_venues_meta';
const EB_API_KEY    = SCRIPT_SECRETS_.EB_API_KEY || '';
const EB_API_BASE   = 'https://www.eventbriteapi.com/v3';
const EB_MB_LIVE_SCORE_THRESHOLD = 2;
const EB_LIVE_MB_TAGS = [
     'rock','punk','hardcore','post-punk','emo','metal','folk','country',
     'americana','bluegrass','jazz','blues','soul','r&b','gospel','reggae',
     'ska','dub','classical','indie','alternative','singer-songwriter','pop',
     'hip-hop','hip hop','rap','funk','disco','new wave','synthpop','darkwave',
'shoegaze','noise','experimental','ambient','electronic','live','band',
];
// Optional season: {start:'MM-DD', end:'MM-DD'} (inclusive, may wrap the year).
// Outside it fetchEventbrite skips the org, so 0s from annual-event orgs don't
// show up as noise. Start each window a few months early: EB_DAYS_AHEAD is 180,
// and tickets usually go on sale well before the event.
// Audit 2026-12-05 (organizer pages + past-events): all IDs valid. Dropped Noise Pop
// (no EB events since Aug 2024; tickets moved to tixr) and Hesher's Pizza (none since May 2025).
const EB_ORGANIZERS = [
  { keyword: 'Public Works SF',              id: '17405142071', default_type: 'dj',
    name_hint: 'Public Works',    city: 'San Francisco',
    maps: 'https://maps.google.com/?q=161+Erie+St+San+Francisco+CA+94103',
    source: 'publicworks' },
  { keyword: '1015 Folsom San Francisco',    id: '20011836089', default_type: 'dj',
    name_hint: '1015 Folsom',     city: 'San Francisco',
    maps: 'https://maps.google.com/?q=1015+Folsom+St+San+Francisco+CA+94103',
    source: '1015folsom' },
  { keyword: 'Monarch SF nightclub',         id: '17594300979', default_type: 'dj',
    name_hint: 'Monarch',         city: 'San Francisco',
    maps: 'https://maps.google.com/?q=101+6th+St+San+Francisco+CA+94103',
    source: 'monarch' },
  { keyword: 'Torch Oakland nightclub',      id: '121289560045', default_type: 'dj',
    name_hint: 'Torch Oakland',   city: 'Oakland',
    maps: 'https://maps.google.com/?q=Torch+Oakland+CA',
    source: 'torch' },
  { keyword: 'Crybaby Oakland',              id: '109986013241', default_type: 'dj',
    name_hint: 'Crybaby Oakland', city: 'Oakland',
    maps: 'https://maps.google.com/?q=Crybaby+Oakland+CA',
    source: 'crybaby' },
  { keyword: '15Utah San Francisco',         id: '18561533542', default_type: 'dj',
    name_hint: '15Utah',          city: 'San Francisco',
    maps: 'https://maps.google.com/?q=15+Utah+St+San+Francisco+CA+94103',
    source: '15utah' },
  { keyword: 'TrapSoul Bay Area',            id: '8474102372', default_type: 'dj',
    name_hint: 'TrapSoul',        city: 'Oakland',
    maps: '', source: 'trapsoul' },
  { keyword: 'The Great Northern SF',        id: '17594122740', default_type: 'live',
    name_hint: 'The Great Northern', city: 'San Francisco',
    maps: 'https://maps.google.com/?q=119+Utah+St+San+Francisco+CA+94103',
    source: 'greatnorthern' },
  { keyword: 'Phoenix Theater Petaluma',     id: '26319831111', default_type: 'live',
    name_hint: 'Phoenix Theater', city: 'Petaluma',
    maps: 'https://maps.google.com/?q=201+Washington+St+Petaluma+CA+94952',
    source: 'phoenix' },
  { keyword: 'Center for New Music SF',      id: '40705970063', default_type: 'live',
    name_hint: 'Center for New Music', city: 'San Francisco',
    maps: 'https://maps.google.com/?q=55+Taylor+St+San+Francisco+CA+94102',
    source: 'cnm' },
  { keyword: 'Other Minds San Francisco',    id: '42963966163', default_type: 'live',
    name_hint: 'Other Minds',     city: 'San Francisco',
    maps: '', source: 'otherminds' },
  { keyword: 'KPFA Radio Berkeley',          id: '31040914973', default_type: 'live',
    name_hint: 'KPFA',            city: 'Berkeley',
    maps: '', source: 'kpfa' },
  { keyword: 'New Music Bay Area',           id: '47460744803', default_type: 'live',
    name_hint: 'New Music Bay Area', city: 'San Francisco',
    maps: '', source: 'newmusicba',
    season: { start: '03-01', end: '06-21' } },  // Garden of Memory, Jun 21 only
  { keyword: 'Biscuits and Blues SF',        id: '1129272961', default_type: 'live',
    name_hint: 'Biscuits and Blues', city: 'San Francisco',
    maps: 'https://maps.google.com/?q=401+Mason+St+San+Francisco+CA+94102',
    source: 'biscuitsblues' },
  { keyword: 'Bay Area Jazz Arts Sound Room Oakland', id: '33356565851', default_type: 'live',
    name_hint: 'Bay Area Jazz & Arts at The Sound Room', city: 'Oakland',
    maps: 'https://maps.google.com/?q=The+Sound+Room+Oakland+CA',
    source: 'soundroom' },
  { keyword: "Smiley's Schooner Saloon Bolinas", id: '18552168442', default_type: 'live',
    name_hint: "Smiley's Schooner Saloon", city: 'Bolinas',
    maps: 'https://maps.google.com/?q=41+Wharf+Rd+Bolinas+CA+94924',
    source: 'smileys' },
  { keyword: 'Make Out Room SF',             id: '40279596193', default_type: 'live',
    name_hint: 'Make Out Room',   city: 'San Francisco',
    maps: 'https://maps.google.com/?q=3225+22nd+St+San+Francisco+CA+94110',
    source: 'makeoutroom' },
  { keyword: 'Noble Cinema Studios SF',      id: '68231408763', default_type: 'live',
    name_hint: 'Noble Cinema Studios', city: 'San Francisco',
    maps: '', source: 'noblecinema' },
  { keyword: '(((folkYEAH!)))',      id: '617904263', default_type: 'live',
    name_hint: '(((folkYEAH!)))', city: '',
    maps: '', source: 'folkyeah' },
  { keyword: 'Hella Creative Oakland',       id: '109816182691', default_type: 'mixed',
    name_hint: 'Hella Creative',  city: 'Oakland',
    maps: '', source: 'hellacreative' },
  { keyword: 'For The Culture Oakland',      id: '108549024241', default_type: 'dj',
    name_hint: 'For The Culture Oakland', city: 'Oakland',
    maps: '', source: 'ftcoakland' },
  { keyword: 'The Faight Collective SF',     id: '75467307963', default_type: 'mixed',
    name_hint: 'The Faight Collective', city: 'San Francisco',
    maps: '', source: 'faight' },
  { keyword: 'Urban Peace Movement Oakland', id: '45670490133', default_type: 'mixed',
    name_hint: 'Urban Peace Movement', city: 'Oakland',
    maps: '', source: 'urbanpeace' },
  { keyword: 'LakeFest Oakland',             id: '84191915683', default_type: 'mixed',
    name_hint: 'LakeFest Oakland', city: 'Oakland',
    maps: '', source: 'lakefest',
    season: { start: '02-01', end: '06-30' } },  // annual, late June
  { keyword: 'Yerba Buena Gardens Festival SF', id: '7205909733', default_type: 'mixed',
    name_hint: 'Yerba Buena Gardens Festival', city: 'San Francisco',
    maps: 'https://maps.google.com/?q=Yerba+Buena+Gardens+San+Francisco+CA',
    source: 'ybgf',
    season: { start: '03-01', end: '10-31' } },  // festival season May-Oct
  { keyword: 'Juneteenth SF',                id: '46748533983', default_type: 'mixed',
    name_hint: 'Juneteenth SF',   city: 'San Francisco',
    maps: '', source: 'juneteenthsf' },
  { keyword: 'Rebel Soul Records Oakland',   id: '121309954816', default_type: 'mixed',
    name_hint: 'Rebel Soul Records', city: 'Oakland',
    maps: '', source: 'rebelsoul',
    season: { start: '02-01', end: '06-30' } },  // Rebel Soul Fest, June (1 event so far)
  { keyword: 'Throwin Bos Oakland',          id: '18766605064', default_type: 'mixed',
    name_hint: "Throwin' Bo's",   city: 'Oakland',
    maps: '', source: 'throwinbos' },
  { keyword: 'United Tribes of Africa Bay Area', id: '15557819704', default_type: 'dj',
    name_hint: 'United Tribes of Africa', city: 'Oakland',
    maps: '', source: 'uta' },
  { keyword: 'FLOSSIN FOR SMILES Oakland',   id: '121226763525', default_type: 'mixed',
    name_hint: 'FLOSSIN FOR SMILES', city: 'Oakland',
    maps: '', source: 'flossin',
    season: { start: '02-01', end: '06-30' } },  // fundraiser, June (1 event so far)
  { keyword: 'All Day All Night Events San Francisco',  id: '14549904341',  default_type: 'dj',
  name_hint: 'All Day All Night',  city: 'San Francisco',
  maps: 'https://maps.google.com/?q=Audio+Nightclub+San+Francisco+CA',
  source: 'alldayallnight' },
];
const EB_CATEGORY_ID = '103';
const EB_DAYS_AHEAD  = 180;

const COMMUNITY_SHEET_NAME  = 'bay_shows_community';
const ALLOWLIST_SHEET_NAME  = 'bay_shows_allowlist';

const USER_CHANGES_SHEET_NAME = 'bay_shows_user_changes';
const USER_CHANGES_COLS = [
  'type','event_id','d','v','a','t','tStart','tEnd','g','p','age','lk','n',
  'submittedBy','submittedAt','approved','rebuilt','et','so'
];
// Types a person can choose; index.html EVENT_TYPES must match.
const USER_EVENT_TYPES = ['live','dj','comedy','theater','dance','film','sports','karaoke','happy_hour','other'];
function userEventType_(v){v=String(v||'').toLowerCase().trim();return USER_EVENT_TYPES.indexOf(v)===-1?'':v;}
function userSoldOut_(v){v=String(v===undefined||v===null?'':v).toLowerCase().trim();return v==='yes'||v==='true'?'yes':v==='no'||v==='false'?'no':'';}
function setUserEventType_(out,et){out.et=et;out.etSet=true;out.dj=et==='dj';return out;}

const RL_URL         = 'https://riotlist.com/sf/';
const HZ_URL         = 'https://19hz.info/eventlisting_BayArea.php';
const YOSHIS_URL     = 'https://yoshis.com/events/calendar';
const PARAMOUNT_URL  = 'https://www.paramountoakland.org/events';
const TM_API_BASE    = 'https://app.ticketmaster.com/discovery/v2';
const TM_DAYS_AHEAD  = 365;   // v2.83: was 180, which cut off the Greek's summer
const TM_API_KEY     = SCRIPT_SECRETS_.TM_API_KEY || '';
const SG_API_KEY     = SCRIPT_SECRETS_.SG_API_KEY || '';
const SG_API_BASE    = 'https://api.seatgeek.com/2';

const EVENTIM_API_BASE = 'https://public-api.eventim.com/websearch/search/api/exploration/v2/productGroups';
const EVENTIM_CITIES = [
  { city_id: '1980', name: 'San Francisco' },
];
const EVENTIM_VENUES = [
  { search_term: 'Stork Club Oakland', venue_name: 'Thee Stork Club',
    city: 'Oakland', maps: 'https://maps.google.com/?q=2330+Telegraph+Ave+Oakland+CA+94612',
    source: 'storkclub' },
  { search_term: 'Mystic Theatre Petaluma', venue_name: 'Mystic Theatre',
    city: 'Petaluma', maps: 'https://maps.google.com/?q=23+Petaluma+Blvd+N+Petaluma+CA+94952',
    source: 'mystictheatre' },
  // v2.85. match: Eventim's own venue name. tidy: drop notes from the titles
  // ("Willy Porter | Sunday Matinee Series"); eventimTidyTitle_.
  { search_term: 'HopMonk Sebastopol', match: 'HopMonk Sebastopol', venue_name: 'HopMonk Tavern Sebastopol',
    city: 'Sebastopol', maps: 'https://maps.google.com/?q=230+Petaluma+Ave+Sebastopol+CA+95472',
    source: 'hopmonksebastopol', tidy: true },
  { search_term: 'HopMonk Tavern Novato', match: 'HopMonk Tavern Novato', venue_name: 'HopMonk Tavern Novato',
    city: 'Novato', maps: 'https://maps.google.com/?q=224+Vintage+Way+Novato+CA+94945',
    source: 'hopmonknovato', tidy: true },
  { search_term: 'Felton Music Hall', match: 'Felton Music Hall', venue_name: 'Felton Music Hall',
    city: 'Felton', maps: 'https://maps.google.com/?q=6275+Hwy+9+Felton+CA+95018',
    source: 'feltonmusichall', tidy: true },
];
const EVENTIM_GENRE_MAP = {
  'Alternative':'alternative','Bluegrass':'bluegrass','Blues':'blues',
  'Dance / Electronic':'electronic','Doom / Stoner Metal':'doom','Emo':'emo',
  'Experimental':'experimental','Folk / Acoustic':'folk','Global Music':'world',
  'Hard Rock / Metal':'metal','Hip Hop':'hip-hop','Hyperpop':'hyperpop',
  'Indie':'indie','Jam Band':'jam','Jazz':'jazz','Latin':'latin',
  'New Wave':'new wave','Pop':'pop','Post Punk':'post-punk','Psych Rock':'psych',
  'Punk':'punk','R&B':'r&b','Reggae':'reggae','Rock':'rock',
  'Singer/Songwriter':'singer-songwriter','Soul':'soul','Tribute Act':'rock',
};
// Not listed on their own; v2.85: they can still give The List's show its link.
const EVENTIM_SKIP_CATEGORIES = {
  'Arts and Theater':true,'Comedy':true,'Lifestyle':true,'Miscellaneous':true,
};

const SG_VENUES = [
  { keyword: 'Miner Auditorium SFJAZZ San Francisco', id: '1608424', name: 'SFJAZZ Center', city: 'San Francisco',
    maps: 'https://maps.google.com/?q=201+Franklin+St+San+Francisco+CA+94102', source: 'sfjazz' },
  { keyword: 'Bill Graham Civic Auditorium San Francisco', id: '1325', name: 'Bill Graham Civic Auditorium', city: 'San Francisco',
    maps: 'https://maps.google.com/?q=99+Grove+St+San+Francisco+CA+94102', source: 'billgraham' },
  { keyword: 'Chase Center San Francisco', id: '467029', name: 'Chase Center', city: 'San Francisco',
    maps: 'https://maps.google.com/?q=Chase+Center+San+Francisco+CA', source: 'chasecenter' },
  { keyword: 'Shoreline Amphitheatre Mountain View', id: '49', name: 'Shoreline Amphitheater', city: 'Mountain View',
    maps: 'https://maps.google.com/?q=1+Amphitheatre+Pkwy+Mountain+View+CA+94043', source: 'shoreline' },
  { keyword: 'The Masonic San Francisco', id: '340289', name: 'Masonic', city: 'San Francisco',
    maps: 'https://maps.google.com/?q=1111+California+St+San+Francisco+CA+94108', source: 'masonic' },
  { keyword: 'Oakland Arena', id: '132', name: 'Oakland Arena', city: 'Oakland',
    maps: 'https://maps.google.com/?q=7000+Coliseum+Way+Oakland+CA+94621', source: 'oaklandarena' },
];

const TM_VENUES = [
  { keyword: 'Paramount Theatre Oakland', id: 'KovZpZAFkIlA', name: 'Paramount Theatre', city: 'Oakland',
    maps: 'https://maps.google.com/?q=2025+Broadway+Oakland+CA+94612', source: 'paramount' },
  { keyword: 'Fox Theater Oakland', id: 'KovZpaKoXe', name: 'Fox Theater', city: 'Oakland',
    maps: 'https://maps.google.com/?q=1807+Telegraph+Ave+Oakland+CA+94612', source: 'fox' },
  { keyword: 'Greek Theatre Berkeley', id: 'KovZpZAFadlA', name: 'Greek Theater', city: 'Berkeley',
    maps: 'https://maps.google.com/?q=2001+Gayley+Rd+Berkeley+CA+94720', source: 'greek' },
  { keyword: 'The Warfield San Francisco', id: 'KovZpZAJe6lA', name: 'Warfield', city: 'San Francisco',
    maps: 'https://maps.google.com/?q=982+Market+St+San+Francisco+CA+94102', source: 'warfield' },
  { keyword: 'Bill Graham Civic Auditorium San Francisco', id: 'KovZpaKope', name: 'Bill Graham Civic Auditorium', city: 'San Francisco',
    maps: 'https://maps.google.com/?q=99+Grove+St+San+Francisco+CA+94102', source: 'billgraham' },
  { keyword: 'Chase Center San Francisco', id: 'KovZ917Ah1H', name: 'Chase Center', city: 'San Francisco',
    maps: 'https://maps.google.com/?q=Chase+Center+San+Francisco+CA', source: 'chasecenter' },
  { keyword: 'Shoreline Amphitheatre Mountain View', id: 'KovZpZA6ta1A', name: 'Shoreline Amphitheater', city: 'Mountain View',
    maps: 'https://maps.google.com/?q=1+Amphitheatre+Pkwy+Mountain+View+CA+94043', source: 'shoreline' },
  { keyword: 'The Masonic San Francisco', id: 'KovZpZAJ6nlA', name: 'Masonic', city: 'San Francisco',
    maps: 'https://maps.google.com/?q=1111+California+St+San+Francisco+CA+94108', source: 'masonic' },
  { keyword: 'Oakland Arena', id: 'KovZpZAJe6nA', name: 'Oakland Arena', city: 'Oakland',
    maps: 'https://maps.google.com/?q=7000+Coliseum+Way+Oakland+CA+94621', source: 'oaklandarena' },
  { keyword: 'Siesta Valley Bowl Orinda', id: 'KovZ917AVph', name: 'Siesta Valley Bowl', city: 'Orinda',
    maps: 'https://maps.google.com/?q=Siesta+Valley+Bowl+Orinda+CA', source: 'siestavalley' },
  { keyword: 'Henry J. Kaiser Center Oakland', id: 'KovZpZAatdJA', name: 'Henry J. Kaiser Center', city: 'Oakland',
    maps: 'https://maps.google.com/?q=10+10th+St+Oakland+CA+94607', source: 'kaiser' },
  { keyword: 'SAP Center San Jose', id: 'KovZpZAJelvA', name: 'SAP Center', city: 'San Jose',
    maps: 'https://maps.google.com/?q=525+W+Santa+Clara+St+San+Jose+CA+95113', source: 'sapcenter' },
  { keyword: 'Frost Amphitheatre', id: 'ZFr9jZdA76', name: 'Frost Amphitheater', city: 'Palo Alto',
    maps: 'https://maps.google.com/?q=Frost+Amphitheater+Stanford+CA', source: 'frost' },
  { keyword: 'Concord Pavilion Concord California', id: 'ZFr9jZe1dd', name: 'Concord Pavilion', city: 'Concord',
    maps: 'https://maps.google.com/?q=2000+Kirker+Pass+Rd+Concord+CA+94521', source: 'concordpavilion' },
  { keyword: 'Golden 1 Center Sacramento', id: 'KovZpZAEF76A', name: 'Golden 1 Center', city: 'Sacramento',
    maps: 'https://maps.google.com/?q=500+David+J+Stern+Walk+Sacramento+CA+95814', source: 'golden1' },
  { keyword: 'Historic BAL Theatre', id: 'KovZpZAEFIdA', name: 'Historic BAL Theatre', city: 'San Leandro',
    maps: 'https://maps.app.goo.gl/R1jNVqGxx9BW7Ztv7', source: 'historicbaltheatre' },
  { keyword: 'UC Theatre', id: 'KovZpZAIE7aA', name: 'UC Theatre', city: 'Berkeley',
    maps: 'https://maps.app.goo.gl/o35FbUXbbP223F4a8', source: 'uctheatre' },
  { keyword: 'Cobbs Comedy Club', id: 'KovZpZAEkFEA', name: 'Cobbs Comedy Club', city: 'San Francisco',
    maps: 'https://maps.app.goo.gl/pUpsZUs3GMuPyVDp8', source: 'cobbscomedyclub' },
  { keyword: 'Levis Stadium', id: 'KovZpZAJaFkA', name: 'Levis Stadium', city: 'Santa Clara',
    maps: 'https://maps.app.goo.gl/6bJ8wkjiuYij59mu7', source: 'levisstadium' },
  { keyword: 'Castro Theatre San Francisco', id: 'KovZpaF_me', name: 'Castro Theatre', city: 'San Francisco',
    maps: 'https://maps.google.com/?q=429+Castro+St+San+Francisco+CA+94114', source: 'castro' },
  { keyword: 'The Fillmore San Francisco', id: 'KovZpZAE6eeA', name: 'The Fillmore', city: 'San Francisco',
    maps: 'https://maps.google.com/?q=1805+Geary+Blvd+San+Francisco+CA+94115', source: 'fillmore' },
  { keyword: 'The Independent San Francisco', id: 'KovZpZAAl7AA', name: 'The Independent', city: 'San Francisco',
    maps: 'https://maps.google.com/?q=628+Divisadero+St+San+Francisco+CA+94117', source: 'independent' },
  { keyword: 'Uptown Theatre Napa', id: 'KovZpZAFktdA', name: 'Uptown Theater', city: 'Napa',
    maps: 'https://maps.google.com/?q=1350+3rd+St+Napa+CA+94559', source: 'uptownnapa' },
];

const FILM_VENUES = [
  'roxie', 'balboa theatre',
  'grand lake theater', 'alamo drafthouse', 'parkway theater',
  'clay theatre', 'sundance kabuki', 'embarcadero cinema',
];

const COMEDY_VENUES = [
  'punch line', 'punchline', 'punch line comedy club',
  "cobb's comedy", 'cobbs comedy',
  'the marsh',
];

// ─── Tier 1: Subgenre tag → top-level genre bucket ───────────────────────────
const SG2G = {
  'punk':'Punk/HC','hardcore':'Punk/HC','post-punk':'Punk/HC','emo':'Punk/HC',
  'powerviolence':'Punk/HC','crust':'Punk/HC','grindcore':'Punk/HC',
  'metal':'Metal','black metal':'Metal','doom':'Metal','sludge':'Metal',
  'death metal':'Metal','thrash':'Metal',
  'noise':'Noise/Experimental','experimental':'Noise/Experimental',
  'industrial':'Noise/Experimental','harsh noise':'Noise/Experimental',
  'power electronics':'Noise/Experimental','idm':'Noise/Experimental',
  'drone':'Noise/Experimental','ambient industrial':'Noise/Experimental',
  'live a/v':'Noise/Experimental','dungeon synth':'Noise/Experimental',
  'house':'House','deep house':'House','tech house':'House',
  'progressive house':'House','funky house':'House','afro house':'House',
  'soulful house':'House','latin house':'House','disco house':'House',
  'french house':'House','garage house':'House','jackin house':'House',
  'melodic house':'House','acid house':'House','bass house':'House',
  'hard house':'House','tropical house':'House','future house':'House',
  'circuit house':'House','big room house':'House','playa tech':'House',
  'techno':'Techno','hard techno':'Techno','melodic techno':'Techno',
  'minimal techno':'Techno','minimal':'Techno','raw techno':'Techno',
  'dark techno':'Techno','hardgroove':'Techno','hard groove':'Techno','tekno':'Techno',
  'trance':'Trance','progressive trance':'Trance','hard trance':'Trance',
  'uplifting trance':'Trance','psytrance':'Trance','big room trance':'Trance',
  'psytech':'Trance','psycore':'Trance','psydub':'Trance',
  'dubstep':'Bass Music','bass music':'Bass Music','riddim':'Bass Music',
  'drum and bass':'Bass Music','jungle':'Bass Music','uk garage':'Bass Music',
  'breaks':'Bass Music','breakbeat':'Bass Music','neurofunk':'Bass Music',
  'liquid dnb':'Bass Music','breakbeat hardcore':'Bass Music',
  'club':'Club/Global','uk funky':'Club/Global','juke':'Club/Global',
  'footwork':'Club/Global','baile funk':'Club/Global','bailefunk':'Club/Global',
  'gqom':'Club/Global','amapiano':'Club/Global','afrobeats':'Club/Global',
  'dancehall':'Club/Global','dembow':'Club/Global','2step':'Club/Global',
  'jersey club':'Club/Global','ghetto tech':'Club/Global',
  'global beats':'Club/Global','world':'Club/Global',
  'reggaeton':'Latin','latin edm':'Latin','latin':'Latin',
  'cumbia':'Latin','electro cumbia':'Latin','perreo':'Latin',
  'latincore':'Latin','latin schranzen':'Latin','neo perreo':'Latin',
  'hip-hop':'Hip-Hop/R&B','hip hop':'Hip-Hop/R&B','r&b':'Hip-Hop/R&B',
  'trap':'Hip-Hop/R&B','soul':'Hip-Hop/R&B','neo soul':'Hip-Hop/R&B',
  'downtempo':'Hip-Hop/R&B','trip-hop':'Hip-Hop/R&B','beats':'Hip-Hop/R&B',
  'trapsoul':'Hip-Hop/R&B','lo-fi':'Hip-Hop/R&B','lo fi':'Hip-Hop/R&B',
  'alternative r&b':'Hip-Hop/R&B','nu jazz':'Hip-Hop/R&B',
  'disco':'Disco/Funk','funk':'Disco/Funk','nu disco':'Disco/Funk',
  'italo disco':'Disco/Funk','boogie':'Disco/Funk','future funk':'Disco/Funk',
  'rare grooves':'Disco/Funk','electro funk':'Disco/Funk',
  'balearic':'Disco/Funk','italo':'Disco/Funk',
  'synthpop':'Electronic/Synth','new wave':'Electronic/Synth',
  'ebm':'Electronic/Synth','darkwave':'Electronic/Synth',
  'goth':'Electronic/Synth','coldwave':'Electronic/Synth',
  'synthwave':'Electronic/Synth','electro':'Electronic/Synth',
  'electropop':'Electronic/Synth','new beat':'Electronic/Synth',
  'eurowave':'Electronic/Synth','synth':'Electronic/Synth',
  'electronic':'Electronic/Synth',
  'reggae':'Reggae/Ska','ska':'Reggae/Ska','dub':'Reggae/Ska',
  'roots reggae':'Reggae/Ska','rocksteady':'Reggae/Ska','lovers rock':'Reggae/Ska',
  'reggae fusion':'Reggae/Ska','conscious reggae':'Reggae/Ska','revival':'Reggae/Ska',
  'ragga':'Reggae/Ska','ska punk':'Reggae/Ska','third wave ska':'Reggae/Ska',
  'indie dance':'Indie/Alt','indie rock':'Indie/Alt','alternative':'Indie/Alt',
  'indie':'Indie/Alt','shoegaze':'Indie/Alt','electronic folk':'Indie/Alt',
  'psych':'Indie/Alt',
  'pop edm':'Pop/EDM','big room':'Pop/EDM','edm':'Pop/EDM',
  'electro house':'Pop/EDM','kpop':'Pop/EDM','dance pop':'Pop/EDM',
  'future bass':'Pop/EDM','melodic dubstep':'Pop/EDM','pop':'Pop/EDM',
  'mashups':'Pop/EDM','eurodance':'Pop/EDM','hyperpop':'Pop/EDM',
  'hardstyle':'Hard Dance','happy hardcore':'Hard Dance','gabber':'Hard Dance',
  'hard dance':'Hard Dance','frenchcore':'Hard Dance','hard bounce':'Hard Dance',
  'hardcore edm':'Hard Dance','fullflex':'Hard Dance',
  'ambient':'Ambient/Classical','classical':'Ambient/Classical',
  'world music':'Ambient/Classical','live electronic':'Ambient/Classical',
  'live synth':'Ambient/Classical','experimental bass':'Ambient/Classical',
  'jazz':'Jazz/Soul','gospel':'Jazz/Soul','blues':'Jazz/Soul',
  'folk':'Folk/Americana','bluegrass':'Folk/Americana','americana':'Folk/Americana',
  'singer-songwriter':'Folk/Americana','jam':'Folk/Americana',
  'rock':'Rock','electronic rock':'Rock','nerdcore':'Rock',
  // v2.50: common MusicBrainz/Last.fm genres that matched nothing (or the
  // wrong bucket by substring) before.
  'rap':'Hip-Hop/R&B','country':'Folk/Americana','alt country':'Folk/Americana',
  'minimal wave':'Electronic/Synth','cold wave':'Electronic/Synth',
  'comedy':'Comedy','stand up comedy':'Comedy',
};

// ─── Tier 2: Artist name keyword heuristics ───────────────────────────────────
const ARTIST_KEYWORDS = [
  [['quartet','quintet','trio','sextet','jazz','big band','swing','bebop',
    'ensemble','jazz orchestra','philharmonic','symphony','chamber',
    'string quartet','string trio'], 'Jazz/Soul'],
  [['opera','baroque','chorale','chorus','choir','sinfon',
    'piano concerto','string ensemble'], 'Ambient/Classical'],
  [['blues band','blues feat','blues project','boogie woogie',
    'gospel','soul revue','soul band','motown tribute'], 'Jazz/Soul'],
  [['mariachi','salsa band','cumbia','afro-cuban','bossa nova','samba',
    'flamenco','tango','banda','norteno','norteño','reggaeton'], 'Latin'],
  [['reggae','ska band','dub sound'], 'Reggae/Ska'],
  [['dj ','d.j. ','deejay','turntablist'], 'House'],
  [['death metal','black metal','thrash'], 'Metal'],
  [['hip hop','hiphop','emcee','mc '], 'Hip-Hop/R&B'],
  [['bluegrass','string band','old time','old-time','jug band'], 'Folk/Americana'],
  [['comedy','comedian','stand-up','standup'], 'Comedy'],
];

// v2.59: whole words only. Substrings gave "Swingin' Utters" Jazz/Soul (swing),
// "Patriot" (trio), "Operator" (opera), "Bandana" (banda). 'sinfon' stays a
// prefix (sinfonia, sinfonietta).
var ARTIST_KEYWORD_PREFIXES_ = { 'sinfon': true };
function artistKeywordHit_(al, kw) {
  var k = kw.trim();
  var pos = al.indexOf(k);
  while (pos !== -1) {
    var before = pos === 0 ? ' ' : al.charAt(pos - 1);
    var after = al.charAt(pos + k.length) || ' ';
    if (!/[a-z0-9]/.test(before) && (ARTIST_KEYWORD_PREFIXES_[k] || !/[a-z0-9]/.test(after))) return true;
    pos = al.indexOf(k, pos + 1);
  }
  return false;
}
function classifyByArtistName(artist) {
  if (!artist) return null;
  const al = (' ' + artist + ' ').toLowerCase();
  for (var i = 0; i < ARTIST_KEYWORDS.length; i++) {
    var keywords = ARTIST_KEYWORDS[i][0];
    var genre    = ARTIST_KEYWORDS[i][1];
    for (var j = 0; j < keywords.length; j++) {
      if (artistKeywordHit_(al, keywords[j])) return genre;
    }
  }
  return null;
}

// ─── Venue seed data ──────────────────────────────────────────────────────────
const VENUE_SEED_DATA = [
  ['black cat','Jazz/Soul','','Jazz/blues/soul club, SF'],
  ['savanna jazz','Jazz/Soul','','Jazz club, SF'],
  ["yoshi's",'Jazz/Soul','East Bay','Jazz club, Oakland'],
  ['yoshis','Jazz/Soul','East Bay',"Alias for Yoshi's"],
  ['freight & salvage','Folk/Americana','East Bay','Folk/acoustic/world venue, Berkeley'],
  ['freight and salvage','Folk/Americana','East Bay','Alias for Freight & Salvage'],
  ['the freight','Folk/Americana','East Bay','Alias for Freight & Salvage'],
  ['kuumbwa jazz','Jazz/Soul','','Jazz club, Santa Cruz'],
  ['bird & beckett','Jazz/Soul','','Jazz bookstore/venue, SF'],
  ['bird and beckett','Jazz/Soul','','Alias for Bird & Beckett'],
  ['shattuck down low','Jazz/Soul','East Bay','Jazz/soul club, Berkeley'],
  ['cafe stritch','Jazz/Soul','','Jazz club, San Jose'],
  ['piedmont piano','Jazz/Soul','','Jazz venue, Oakland'],
  ['sf symphony','Ambient/Classical','','Symphony hall, SF'],
  ['davies symphony','Ambient/Classical','','Symphony hall, SF'],
  ['herbst theatre','Ambient/Classical','','Classical venue, SF'],
  ['grace cathedral','Ambient/Classical','','Cathedral concerts, SF'],
  ['zellerbach hall','Ambient/Classical','East Bay','Concert hall, Berkeley'],
  ['zellerbach','Ambient/Classical','East Bay','Alias for Zellerbach Hall'],
  ['first unitarian','Ambient/Classical','','Classical/chamber, SF'],
  ['cowell theater','Ambient/Classical','','Fort Mason, SF'],
  ['halcyon','Techno','','Techno club, SF'],
  ['1015 folsom','Techno','','Nightclub, SF'],
  ['1015','Techno','','Alias for 1015 Folsom'],
  ['audio sf','Techno','','Techno club, SF'],
  ['audio nightclub','Techno','','Alias for Audio SF'],
  ['temple sf','Techno','','Nightclub, SF'],
  ['temple nightclub','Techno','','Alias for Temple SF'],
  ['endgame sf','Techno','','Techno/electronic, SF'],
  ['verso','Techno','','Electronic club, SF'],
  ['public works','House','','House/dance club, SF'],
  ['better days','House','','House music venue, SF'],
  ['monarch sf','House','','Bar/club, SF'],
  ['monarch','House','','Alias for Monarch SF'],
  ['dna lounge','Electronic/Synth','','Mixed programming, SF'],
  ['the stud','Club/Global','','Queer club, SF'],
  ['924 gilman street','Punk/HC','East Bay','DIY punk venue, Berkeley'],
  ['924 gilman','Punk/HC','East Bay','Alias for 924 Gilman Street'],
  ['gilman','Punk/HC','East Bay','Alias for 924 Gilman'],
  ["eli's mile high club",'Jazz/Soul','East Bay','Blues/R&B bar, Oakland'],
  ['stork club','Punk/HC','East Bay','DIY venue, Oakland'],
  ['knockout','Punk/HC','','Bar/venue, SF'],
  ['hemlock tavern','Punk/HC','','Rock/punk bar, SF'],
  ['thee parkside','Punk/HC','','Rock/punk venue, SF'],
  ['bottom of the hill','Indie/Alt','','Indie rock venue, SF'],
  ['rickshaw stop','Indie/Alt','','Indie venue, SF'],
  ['great american music hall','Indie/Alt','','Historic venue, SF'],
  ['fillmore','Indie/Alt','','Historic venue, SF'],
  ['the independent','Indie/Alt','','Indie venue, SF'],
  ['independent sf','Indie/Alt','','Alias for The Independent'],
  ['chapel sf','Indie/Alt','','Venue/bar, SF'],
  ['the chapel','Indie/Alt','','Concert venue, SF'],
  ["slim's",'Indie/Alt','','Rock venue, SF'],
  ['cafe du nord','Indie/Alt','','Venue, SF'],
  ['hotel utah','Indie/Alt','','Indie/folk venue, SF'],
  ['the hotel utah saloon','Indie/Alt','','Alias for Hotel Utah'],
  ['hotel utah saloon','Indie/Alt','','Alias for Hotel Utah'],
  ['brick & mortar music hall','Indie/Alt','','Indie/electronic venue, SF'],
  ['brick and mortar music hall','Indie/Alt','','Alias for Brick & Mortar Music Hall'],
  ['brick & mortar','Indie/Alt','','Alias for Brick & Mortar Music Hall'],
  ['svn west','Indie/Alt','','Event space, SF'],
  ['the historic sf mint','Indie/Alt','','Historic event venue, SF'],
  ['the grand','Indie/Alt','','Event venue, SF'],
  ['starline social club','Indie/Alt','East Bay','Venue, Oakland'],
  ['cornerstone','Indie/Alt','East Bay','Venue, Berkeley'],
  ['august hall','Indie/Alt','SF','Venue, SF'],
  ['regency ballroom','Indie/Alt','SF','Ballroom venue, SF'],
  ['fox theater','Indie/Alt','East Bay','Theater/venue, Oakland'],
  ['fox theatre','Indie/Alt','East Bay','Alias for Fox Theater'],
  ['uc theatre','Indie/Alt','East Bay','Theater/venue, Berkeley'],
  ['uc theater','Indie/Alt','East Bay','Alias for UC Theatre'],
  ['warfield','Indie/Alt','SF','Historic venue, SF'],
  ["bimbo's",'Indie/Alt','SF','Supper club/venue, SF'],
  ['bimbos','Indie/Alt','SF',"Alias for Bimbo's"],
  ['the masonic','Indie/Alt','SF','Auditorium, SF'],
  ['elbo room','Indie/Alt','East Bay','Bar/venue, Oakland'],
  ['throckmorton theatre','Folk/Americana','North Bay','Folk/acoustic venue, Mill Valley'],
  ['throckmorton','Folk/Americana','North Bay','Alias for Throckmorton Theatre'],
  ['la pena cultural center','Latin','East Bay','Latin/world music, Berkeley'],
  ['la pena','Latin','East Bay','Alias for La Pena Cultural Center'],
  ['ashkenaz','Club/Global','East Bay','World/dance music venue, Berkeley'],
  ['punch line','Comedy','SF','Comedy club, SF'],
  ['punchline','Comedy','SF','Alias for Punch Line'],
  ["cobb's comedy",'Comedy','SF','Comedy club, SF'],
  ['the marsh','Comedy','','Theater/comedy, SF'],
  ['chase center','Pop/EDM','SF','Arena, SF'],
  ['concord pavilion','Indie/Alt','East Bay','Amphitheater, Concord'],
  ['orinda theatre','Folk/Americana','East Bay','Historic theatre, Orinda — concerts + comedy'],
  ['orinda movies','Folk/Americana','East Bay','Alias for Orinda Theatre'],
  ['halcyon',          'Techno',              'SF', 'Techno club, SF'],
  ['kilowatt',         'Punk/HC',             'SF', 'Punk/rock bar, SF'],
  ['the lab',          'Noise/Experimental',  'SF', 'Experimental art space, SF'],
  ['the knockout',     'Punk/HC',             'SF', 'Punk/rock bar, SF'],
  ['continental club', 'Indie/Alt',           'East Bay', 'Bar/venue, Oakland'],
  ['mountain winery',      'Indie/Alt',          'Peninsula/South Bay', 'Amphitheater, Saratoga'],
  ['meritage resort',      'Jazz/Soul',           'Napa/Sonoma',         'Resort venue, Napa'],
  ['fireside lounge',      'Indie/Alt',           'East Bay',            'Bar/venue, Alameda'],
  ['revolution cafe',      'Jazz/Soul',           'East Bay',            'Cafe/venue, Oakland'],
  ['mosswood park',        'Indie/Alt',           'East Bay',            'Park venue, Oakland'],
  ['crepe place',          'Indie/Alt',           'Santa Cruz',          'Bar/venue, Santa Cruz'],
  ['ivy room',             'Indie/Alt',           'East Bay',            'Bar/venue, Albany'],
  ['4 star theater', 'Indie/Alt', 'SF', 'Neighborhood theater/venue, SF'],
  ['sjz summerfest', 'Jazz/Soul', 'Peninsula/South Bay', 'San Jose Jazz Summer Fest (all stages)'],
// Crybaby already in VENUE_SEED_DATA via EB_ORGANIZERS
];

const SJZ_URL          = 'https://summerfest.sanjosejazz.org/lineup';
const SJZ_TICKET_URL   = 'https://summerfest.sanjosejazz.org/buy-now';
const SJZ_MAPS_URL     = 'https://maps.google.com/?q=Plaza+de+Cesar+Chavez+San+Jose+CA+95113';
const SJZ_ACTIVE_START = '-05-01';   // MM-DD: start fetching on May 1
const SJZ_ACTIVE_END   = '-08-31';   // MM-DD: stop fetching after Aug 31
const SJZ_DATES = {
  'fri': '2026-08-07',
  'sat': '2026-08-08',
  'sun': '2026-08-09',
};
const SJZ_STAGE_MAP = {
  'jay paul company main stage':             ['Main Stage',          'jazz'],
  'main stage':                              ['Main Stage',          'jazz'],
  'pg&e latin tropical stage':               ['Latin Tropical Stage','latin'],
  'latin tropical stage':                    ['Latin Tropical Stage','latin'],
  'blues/big easy stage':                    ['Blues Stage',         'blues'],
  'blues big easy stage':                    ['Blues Stage',         'blues'],
  'montgomery theater stage':                ['Montgomery Theater',  'jazz'],
  'sjz break room stage':                    ['Break Room Stage',    'jazz'],
  'break room stage':                        ['Break Room Stage',    'jazz'],
  'signia club regent stage':                ['Club Regent Stage',   'jazz'],
  'club regent stage':                       ['Club Regent Stage',   'jazz'],
  'asml next gen stage at sjma':             ['Next Gen Stage',      'jazz'],
  'next gen stage at sjma':                  ['Next Gen Stage',      'jazz'],
  'applied materials community swing stage': ['Swing Stage',         'jazz'],
  'community swing stage':                   ['Swing Stage',         'jazz'],
};

function fetchSjzFest() {
  // Gate: only active during the summer window
  var today = formatLocalDate(new Date());
  var yearStr = today.substring(0, 4);
  var activeStart = yearStr + SJZ_ACTIVE_START;
  var activeEnd   = yearStr + SJZ_ACTIVE_END;
  if (today < activeStart || today > activeEnd) {
    Logger.log('fetchSjzFest: outside active window (' + activeStart + '–' + activeEnd + '), skipping');
    return [];
  }
 
  var html = fetchUrl(SJZ_URL);
  if (!html) {
    Logger.log('fetchSjzFest: fetch failed for ' + SJZ_URL);
    return [];
  }
 
  return parseSjzFest(html);
}

function parseSjzFest(html) {
  var events = [];
  var seenSlugs = {};
 
  // Split on every opening <h3 tag. Block[0] is pre-first-h3 content; skip it.
  var blocks = html.split(/<h3[^>]*>/i);
 
  for (var i = 1; i < blocks.length; i++) {
    var block = blocks[i];
 
    // ── 1. Artist name from the <a> inside the h3 ──────────────────────────
    var nameM = block.match(/href=["']([^"']*\/artists\/([^"']+))["'][^>]*>([\s\S]*?)<\/a>\s*<\/h3>/i);
    if (!nameM) continue;
 
    var artistUrl  = nameM[1];
    var artistSlug = nameM[2];          // e.g. "gretchen-parlato-quartet-2"
    var artistName = decodeHtml(nameM[3].replace(/<[^>]+>/g, '').trim());
    if (!artistName || artistName.length < 2) continue;
 
    // Dedup: the page renders each card twice. The href slug is unique per set
    // (repeat appearances get -2, -3 suffixes), so it's our dedup key.
    if (seenSlugs[artistSlug]) continue;
    seenSlugs[artistSlug] = true;
 
    // ── 2. Content after </h3>: strip tags → plain-text lines ──────────────
    var afterH3 = block.substring(block.indexOf('</h3>') + 5);
    var lines = afterH3
      .replace(/<[^>]+>/g, '\n')         // tags → newlines
      .split('\n')
      .map(function(l) { return decodeHtml(l).trim(); })
      .filter(function(l) {
        return l.length > 0
          && !/^\[/.test(l)              // drop "[Play Video]" / "[Artist Details]"
          && !/^theicons\.co/.test(l)    // drop SVG artifact text
          && !/All Stages and Higher/.test(l);
      });
 
    if (lines.length < 2) continue;
 
    var dateLine  = lines[0];   // e.g. "Fri, Aug 7 @ 5:45pm"
    var stageLine = lines[1];   // e.g. "Jay Paul Company Main Stage"
 
    // ── 3. Date ─────────────────────────────────────────────────────────────
    var dayM = dateLine.match(/^(Fri|Sat|Sun)\b/i);
    if (!dayM) continue;
    var iso = SJZ_DATES[dayM[1].toLowerCase()];
    if (!iso) continue;
 
    // ── 4. Time ─────────────────────────────────────────────────────────────
    var timeStr = '';
    var specialM = dateLine.match(/\b(Midnight|Noon)\b/i);
    if (specialM) {
      timeStr = specialM[1].toLowerCase() === 'midnight' ? '12am' : '12pm';
    } else {
      var atM = dateLine.match(/@\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm))/i);
      if (atM) timeStr = atM[1].toLowerCase().replace(/\s+/g, '');
    }
 
    // ── 5. Stage → venue name + genre hint ──────────────────────────────────
    var stageRaw = stageLine.trim();
    var stageKey = stageRaw.toLowerCase();
    var stageEntry = SJZ_STAGE_MAP[stageKey];
    var venueName, genreHint;
    if (stageEntry) {
      venueName  = 'SJZ Summerfest - ' + stageEntry[0];
      genreHint  = stageEntry[1];
    } else {
      // Fallback: strip known sponsor prefixes and try again
      var stripped = stageKey
        .replace(/^jay paul company\s+/,        '')
        .replace(/^pg&e\s+/,                    '')
        .replace(/^applied materials\s+/,       '')
        .replace(/^asml\s+/,                    '')
        .replace(/^signia\s+/,                  '')
        .trim();
      stageEntry = SJZ_STAGE_MAP[stripped];
      if (stageEntry) {
        venueName = 'SJZ Summerfest - ' + stageEntry[0];
        genreHint = stageEntry[1];
      } else {
        Logger.log('parseSjzFest: unmapped stage "' + stageRaw + '" for "' + artistName + '" — add to SJZ_STAGE_MAP');
        venueName = 'SJZ Summerfest';
        genreHint = 'jazz';
      }
    }
 
    // ── 6. Build event object ────────────────────────────────────────────────
    var ev = {
      date:     iso,
      venue:    venueName,
      maps_url: SJZ_MAPS_URL,
      _city:    'San Jose',
      meta:     timeStr,
      bands:    [artistName],
      lk:       SJZ_TICKET_URL,
      so:       false,
      _source:  'sjzfest',
    };
    if (genreHint) ev._tmSg = genreHint;
 
    events.push(ev);
  }
 
  Logger.log('parseSjzFest: ' + events.length + ' sets parsed');
  return events;
}

function testSjzFetch() {
  var html = fetchUrl(SJZ_URL);
  if (!html) { Logger.log('testSjzFetch: fetch failed'); return; }
 
  var events = parseSjzFest(html);
  Logger.log('testSjzFetch: ' + events.length + ' total sets');
 
  // Per-day breakdown
  var byDay = {}, stageHits = {}, stageMisses = [];
  events.forEach(function(ev) {
    byDay[ev.date] = (byDay[ev.date] || 0) + 1;
    stageHits[ev.venue] = (stageHits[ev.venue] || 0) + 1;
    if (ev.venue === 'SJZ Summerfest') stageMisses.push(ev.bands[0]);
  });
 
  Logger.log('--- Day counts ---');
  Object.keys(byDay).sort().forEach(function(d) {
    Logger.log('  ' + d + ': ' + byDay[d] + ' sets');
  });
 
  Logger.log('--- Venue/stage counts ---');
  Object.keys(stageHits).sort().forEach(function(v) {
    Logger.log('  ' + stageHits[v] + '  ' + v);
  });
 
  if (stageMisses.length) {
    Logger.log('--- UNMAPPED STAGES (need SJZ_STAGE_MAP update) ---');
    stageMisses.forEach(function(a) { Logger.log('  ' + a); });
  }
 
  Logger.log('--- First 10 sets ---');
  events.slice(0, 10).forEach(function(ev) {
    Logger.log(
      ev.date + ' ' + (ev.meta || '??') + ' | ' +
      ev.bands[0] + ' | ' + ev.venue +
      ' | sg=' + (ev._tmSg || '-')
    );
  });
}

// ─── Venue registry loader ────────────────────────────────────────────────────
function loadVenueRegistry() {
  const folder = DriveApp.getFolderById(FOLDER_ID);
  const iter   = folder.getFilesByName(VENUE_SHEET_NAME);
  if (!iter.hasNext()) {
    Logger.log('WARNING: Venue sheet not found — run setupVenueRegistry() first. Returning empty registry.');
    return {};
  }
  const sheet = SpreadsheetApp.openById(iter.next().getId()).getSheets()[0];
  const data  = sheet.getDataRange().getValues();
  const registry = {};
  for (var i = 1; i < data.length; i++) {
    var row=data[i],name=String(row[0]||'').trim(),genre=String(row[1]||'').trim(),region=String(row[2]||'').trim(),active=row[4];
    if(!name||!genre)continue;
    if(active!==''&&active!==null&&String(active).toUpperCase()==='FALSE')continue;
    var loc={address:String(row[5]||'').trim(),city:String(row[6]||'').trim(),state:String(row[7]||'').trim(),zip:String(row[8]||'').trim(),lat:row[9]?parseFloat(row[9]):null,lng:row[10]?parseFloat(row[10]):null};
    var website=String(row[11]||'').trim();
    var display=String(row[12]||'').trim();  // v2.44: column M "Display Name" (VenueNames.js)
    registry[name.toLowerCase()]={genre:genre,regionOverride:region||null,location:(loc.address||loc.city||loc.lat)?loc:null,website:website||null,display:display||null,size:venueSize_(row[13])};  // v2.94: column N "Size"
  }
  fillVenueSizes_(registry);
  Logger.log('Loaded '+Object.keys(registry).length+' venues from registry sheet');
  return registry;
}

function classifyByVenue(venue,venueRegistry){if(!venue||!venueRegistry)return null;const vl=venue.toLowerCase().trim();if(venueRegistry[vl])return venueRegistry[vl].genre;const keys=Object.keys(venueRegistry);for(var i=0;i<keys.length;i++){if(vl.indexOf(keys[i])!==-1)return venueRegistry[keys[i]].genre;}return null;}

function lookupVenueMeta(venue, venueRegistry) {
  if (!venue || !venueRegistry) return {};
  // v2.44: shared matcher with guards (VenueNames.js venueRegistryMatch_).
  var hit = venueRegistryMatch_(venue, venueRegistry), entry = hit && hit.entry;
  if (!entry) return {};
  var out = {};
  if (entry.location) {
    if (entry.location.address) out.addr    = entry.location.address;
    if (entry.location.city)    out.city    = entry.location.city;
    if (entry.location.state)   out.state   = entry.location.state;
    if (entry.location.zip)     out.zip     = entry.location.zip;
    if (entry.location.lat)     out.lat     = entry.location.lat;
    if (entry.location.lng)     out.lng     = entry.location.lng;
  }
  if (entry.website)        out.website = entry.website;
  if (entry.size)           out.vs      = entry.size;   // v2.94
  if (entry.regionOverride) out.region  = entry.regionOverride;  // ← THIS WAS MISSING
  return out;
}

function setupVenueRegistry(){const folder=DriveApp.getFolderById(FOLDER_ID);const iter=folder.getFilesByName(VENUE_SHEET_NAME);var ss;if(iter.hasNext()){Logger.log('Sheet already exists — opening existing sheet');ss=SpreadsheetApp.openById(iter.next().getId());}else{ss=SpreadsheetApp.create(VENUE_SHEET_NAME);const file=DriveApp.getFileById(ss.getId());folder.addFile(file);try{DriveApp.getRootFolder().removeFile(file);}catch(e){}Logger.log('Created new sheet: '+VENUE_SHEET_NAME);}const sheet=ss.getSheets()[0];sheet.setName('Venues');const headers=['Venue Name','Genre','Region Override','Notes','Active','Address','City','State','Zip','Lat','Lng','Website','Display Name'];sheet.getRange(1,1,1,headers.length).setValues([headers]);const headerRange=sheet.getRange(1,1,1,headers.length);headerRange.setBackground('#1a1a2e');headerRange.setFontColor('#e8ff47');headerRange.setFontWeight('bold');sheet.setFrozenRows(1);const existingRows=sheet.getLastRow();if(existingRows<=1){const rows=VENUE_SEED_DATA.map(function(row){return[row[0],row[1],row[2],row[3],true,'','','','','','',''];});sheet.getRange(2,1,rows.length,12).setValues(rows);Logger.log('Wrote '+rows.length+' seed venues');}const validGenres=Object.values(SG2G).filter(function(v,i,a){return a.indexOf(v)===i;}).sort();sheet.getRange(2,2,500,1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(validGenres,true).setAllowInvalid(true).build());sheet.getRange(2,3,500,1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(validRegions(),true).setAllowInvalid(false).build());sheet.getRange(2,5,500,1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['TRUE','FALSE'],true).build());[240,160,180,260,70,220,130,60,70,90,90,220,200].forEach(function(w,i){sheet.setColumnWidth(i+1,w);});Logger.log('setupVenueRegistry complete. Sheet URL: '+ss.getUrl());}

function updateVenueSheetFormatting(){const folder=DriveApp.getFolderById(FOLDER_ID);const iter=folder.getFilesByName(VENUE_SHEET_NAME);if(!iter.hasNext()){Logger.log('ERROR: Sheet not found.');return;}const sheet=SpreadsheetApp.openById(iter.next().getId()).getSheets()[0];const validGenres=Object.values(SG2G).filter(function(v,i,a){return a.indexOf(v)===i;}).sort();sheet.getRange(2,2,500,1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(validGenres,true).setAllowInvalid(true).build());sheet.getRange(2,3,500,1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(validRegions(),true).setAllowInvalid(false).build());sheet.getRange(2,5,500,1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['TRUE','FALSE'],true).build());[240,160,180,260,70,220,130,60,70,90,90,220,200].forEach(function(w,i){sheet.setColumnWidth(i+1,w);});var headerRow=sheet.getRange(1,1,1,12).getValues()[0];if(!headerRow[5]||headerRow[5]==='')sheet.getRange(1,6,1,7).setValues([['Address','City','State','Zip','Lat','Lng','Website']]);else if(!headerRow[11]||headerRow[11]==='')sheet.getRange(1,12,1,1).setValues([['Website']]);Logger.log('updateVenueSheetFormatting complete. '+(sheet.getLastRow()-1)+' venue rows.');}

function styleHeader(sheet,numCols){var r=sheet.getRange(1,1,1,numCols);r.setBackground('#1a1a2e');r.setFontColor('#e8ff47');r.setFontWeight('bold');sheet.setFrozenRows(1);}

function setupOverridesSheet(){const folder=DriveApp.getFolderById(FOLDER_ID);const iter=folder.getFilesByName(OVERRIDES_SHEET_NAME);var ss;if(iter.hasNext()){ss=SpreadsheetApp.openById(iter.next().getId());}else{ss=SpreadsheetApp.create(OVERRIDES_SHEET_NAME);const file=DriveApp.getFileById(ss.getId());folder.addFile(file);try{DriveApp.getRootFolder().removeFile(file);}catch(e){}}var artistSheet=ss.getSheets()[0];artistSheet.setName('Artists');var ah=['Artist Name','Tags (comma-separated)','Top-Level Genre','Links (JSON)','Notes'];artistSheet.getRange(1,1,1,ah.length).setValues([ah]);styleHeader(artistSheet,ah.length);[220,280,160,280,200].forEach(function(w,i){artistSheet.setColumnWidth(i+1,w);});var validGenres=Object.values(SG2G).filter(function(v,i,a){return a.indexOf(v)===i;}).sort();artistSheet.getRange(2,3,500,1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(validGenres,true).setAllowInvalid(true).build());var venueSheet=ss.getSheetByName('Venues')||ss.insertSheet('Venues');var vh=['Venue Name','Genre','Region Override','Notes'];venueSheet.getRange(1,1,1,vh.length).setValues([vh]);styleHeader(venueSheet,vh.length);[240,160,180,260].forEach(function(w,i){venueSheet.setColumnWidth(i+1,w);});venueSheet.getRange(2,2,500,1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(validGenres,true).setAllowInvalid(true).build());venueSheet.getRange(2,3,500,1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(validRegions(),true).setAllowInvalid(false).build());Logger.log('setupOverridesSheet complete: '+ss.getUrl());}

function loadOverrides(){var overrides={artists:{},venues:{}};const folder=DriveApp.getFolderById(FOLDER_ID);const iter=folder.getFilesByName(OVERRIDES_SHEET_NAME);if(!iter.hasNext())return overrides;const ss=SpreadsheetApp.openById(iter.next().getId());try{var aSheet=ss.getSheetByName('Artists');if(aSheet){var aData=aSheet.getDataRange().getValues();for(var i=1;i<aData.length;i++){var name=artistCacheKey(String(aData[i][0]||''));if(!name)continue;var tags=String(aData[i][1]||'').split(',').map(function(t){return t.trim();}).filter(Boolean);var genre=String(aData[i][2]||'').trim();var pl=parseOverrideLinks_(aData[i][3]);overrides.artists[name]={tags:tags,genre:genre,links:pl.links,clearLinks:pl.clear};}}}catch(e){Logger.log('Error loading artist overrides: '+e);}try{var vSheet=ss.getSheetByName('Venues');if(vSheet){var vData=vSheet.getDataRange().getValues();for(var i=1;i<vData.length;i++){var vname=String(vData[i][0]||'').trim().toLowerCase();if(!vname)continue;overrides.venues[vname]={genre:String(vData[i][1]||'').trim(),regionOverride:String(vData[i][2]||'').trim()||null};}}}catch(e){Logger.log('Error loading venue overrides: '+e);}Logger.log('Loaded overrides: '+Object.keys(overrides.artists).length+' artists, '+Object.keys(overrides.venues).length+' venues');return overrides;}

function setupTaxonomySheet(){const folder=DriveApp.getFolderById(FOLDER_ID);const iter=folder.getFilesByName(TAXONOMY_SHEET_NAME);var ss;if(iter.hasNext()){ss=SpreadsheetApp.openById(iter.next().getId());}else{ss=SpreadsheetApp.create(TAXONOMY_SHEET_NAME);const file=DriveApp.getFileById(ss.getId());folder.addFile(file);try{DriveApp.getRootFolder().removeFile(file);}catch(e){}}var sheet=ss.getSheets()[0];sheet.setName('Taxonomy');var headers=['Subgenre Tag','Top-Level Genre','Source','Notes'];sheet.getRange(1,1,1,headers.length).setValues([headers]);styleHeader(sheet,headers.length);sheet.setFrozenRows(1);[220,180,100,260].forEach(function(w,i){sheet.setColumnWidth(i+1,w);});var existingTags={};var lastRow=sheet.getLastRow();if(lastRow>1){var existing=sheet.getRange(2,1,lastRow-1,1).getValues();existing.forEach(function(r){if(r[0])existingTags[String(r[0]).toLowerCase().trim()]=true;});}var rows=[];Object.keys(SG2G).forEach(function(tag){if(!existingTags[tag])rows.push([tag,SG2G[tag],'sg2g','']);});try{var cacheText=readJsonFile(MB_CACHE_DOC_NAME);if(cacheText){var cache=JSON.parse(cacheText);Object.values(cache).forEach(function(entry){(entry.tags||[]).forEach(function(t){var name=typeof t==='object'?t.name:t;if(!name)return;var k=name.toLowerCase().trim();if(!SG2G[k]&&!existingTags[k]){rows.push([k,'','mb_cache','Seen in MB data']);existingTags[k]=true;}});});}}catch(e){}if(rows.length>0)sheet.getRange(lastRow+1,1,rows.length,4).setValues(rows);var validGenres=Object.values(SG2G).filter(function(v,i,a){return a.indexOf(v)===i;}).sort();sheet.getRange(2,2,Math.max(sheet.getLastRow(),500),1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(validGenres,true).setAllowInvalid(true).build());Logger.log('setupTaxonomySheet complete: '+ss.getUrl());}

function loadTaxonomy(){const folder=DriveApp.getFolderById(FOLDER_ID);const iter=folder.getFilesByName(TAXONOMY_SHEET_NAME);if(!iter.hasNext())return SG2G;const ss=SpreadsheetApp.openById(iter.next().getId());const sheet=ss.getSheetByName('Tag Mapping')||ss.getSheets()[0];const data=sheet.getDataRange().getValues();const numCols=data[0]?data[0].length:0;const topColIdx=(numCols>=3)?2:1;var taxonomy={};for(var i=1;i<data.length;i++){var tag=String(data[i][0]||'').trim().toLowerCase(),genre=String(data[i][topColIdx]||'').trim();if(tag&&genre)taxonomy[tag]=genre;}Object.keys(SG2G).forEach(function(k){if(!taxonomy[k])taxonomy[k]=SG2G[k];});Logger.log('Loaded taxonomy: '+Object.keys(taxonomy).length+' tags');return taxonomy;}

function writeTaxonomyJSON(){const folder=DriveApp.getFolderById(FOLDER_ID);const iter=folder.getFilesByName(TAXONOMY_SHEET_NAME);if(!iter.hasNext()){Logger.log('writeTaxonomyJSON: taxonomy sheet not found');return null;}const ss=SpreadsheetApp.openById(iter.next().getId());var tagToSub={},subToTop={},tops=[],migration={};var tagMappingSheet=ss.getSheetByName('Tag Mapping');if(tagMappingSheet){var tm=tagMappingSheet.getDataRange().getValues();for(var i=1;i<tm.length;i++){var tag=String(tm[i][0]||'').trim().toLowerCase(),sub=String(tm[i][1]||'').trim(),top=String(tm[i][2]||'').trim();if(tag&&sub)tagToSub[tag]=sub;if(sub&&top&&!subToTop[sub])subToTop[sub]=top;}}var subgenresSheet=ss.getSheetByName('Subgenres');if(subgenresSheet){var sg=subgenresSheet.getDataRange().getValues();for(var i=1;i<sg.length;i++){var sub=String(sg[i][0]||'').trim(),top=String(sg[i][1]||'').trim();if(sub&&top)subToTop[sub]=top;}}var topsSheet=ss.getSheetByName('Top-Level Genres');if(topsSheet){var tt=topsSheet.getDataRange().getValues();for(var i=1;i<tt.length;i++){var top=String(tt[i][0]||'').trim();if(top)tops.push(top);}}var migrationSheet=ss.getSheetByName('Migration Map');if(migrationSheet){var mm=migrationSheet.getDataRange().getValues();for(var i=1;i<mm.length;i++){var oldTop=String(mm[i][0]||'').trim(),newTop=String(mm[i][1]||'').trim(),defSub=String(mm[i][2]||'').trim();if(oldTop&&newTop&&newTop!=='(SPLIT)')migration[oldTop]={newTop:newTop,defaultSub:defSub};}}var GENRE_COLORS={'Electronic':'#5b6cff','Hip-Hop/R&B':'#e07b3d','Indie/Alt':'#9c6bd6','Rock':'#c2410c','Punk/HC':'#dc2626','Metal':'#525252','Folk/Americana':'#a16207','Jazz/Soul':'#0891b2','Latin':'#db2777','Reggae/Ska':'#16a34a','Noise/Experimental':'#7c3aed','Ambient':'#0d9488','Classical':'#7e22ce','Comedy':'#ca8a04','Pop':'#f472b6'};
_trashGoogleDocIfExists(TAXONOMY_JSON_DOC_NAME);
writeJsonFile(TAXONOMY_JSON_DOC_NAME, JSON.stringify({_meta:{version:'v2',generated_at:new Date().toISOString(),source_sheet:TAXONOMY_SHEET_NAME},tops:tops,subToTop:subToTop,tagToSub:tagToSub,colors:GENRE_COLORS,migration:migration}));
// v2.28: return the display lists so buildBayShows can embed them in the feed.
var subgenresByTop={};Object.keys(subToTop).forEach(function(sub){var top=subToTop[sub];if(tops.length&&tops.indexOf(top)===-1)return;(subgenresByTop[top]=subgenresByTop[top]||[]).push(sub);});Object.keys(subgenresByTop).forEach(function(t){subgenresByTop[t].sort();});
// tagToSub counts tag→subgenre entries from the 'Tag Mapping' sheet only.
  // loadTaxonomy() reports a larger number because it also counts tags that have
  // a top-level genre assignment but no subgenre row — not data loss.
  Logger.log('writeTaxonomyJSON: wrote ' + Object.keys(tagToSub).length +
             ' tag→subgenre mappings (tags with top-level genre but no subgenre row are normal and excluded from this count)');
  return {tops:tops,subgenresByTop:subgenresByTop,colors:GENRE_COLORS};
}

// v2.28: both extractors take optional in-memory events (+ registry/taxonomy) so
// buildBayShows can run them without re-reading the feed file. Called with no
// args (from the editor or refreshTodoSheets) they read bay_shows_merged as before.
// v2.37: a time-based trigger calls them with its event object as the first arg,
// which is truthy but not an array ("events.forEach is not a function"). Only a
// real array counts as in-memory events; anything else reads the feed file.
function readMergedEvents_(){const docText=readJsonFile(OUTPUT_DOC_NAME);if(!docText){Logger.log('ERROR: '+OUTPUT_DOC_NAME+' not found');return null;}try{return (function(f){var ev=f&&f.events;return Array.isArray(ev)?ev:[];})(JSON.parse(docText.slice(docText.indexOf('{'))));}catch(e){Logger.log('ERROR: '+e);return null;}}

function extractVenueGaps(eventsIn,registryIn){Logger.log('extractVenueGaps: starting');const fromBuild=Array.isArray(eventsIn);const events=fromBuild?eventsIn:readMergedEvents_();if(!events)return;const venueRegistry=(fromBuild&&registryIn)||loadVenueRegistry();const registeredKeys=Object.keys(venueRegistry);var venueMap={};events.forEach(function(ev){var v=(ev.v||'').trim();if(!v)return;var k=v.toLowerCase();if(!venueMap[k])venueMap[k]={display:v,city:ev.c||'',region:ev.r||'',sources:{},count:0};venueMap[k].count++;venueMap[k].sources[ev.s||'unknown']=true;if(!venueMap[k].city&&ev.c)venueMap[k].city=ev.c;});var gaps=[];Object.keys(venueMap).forEach(function(k){var matched=registeredKeys.some(function(rk){return k===rk||k.indexOf(rk)!==-1||rk.indexOf(k)!==-1;});if(!matched&&!venueRegistryMatch_(venueMap[k].display,venueRegistry))gaps.push(venueMap[k]);});gaps.sort(function(a,b){return b.count-a.count;});Logger.log('Found '+gaps.length+' unregistered venues');var folder=DriveApp.getFolderById(FOLDER_ID);var todoIter=folder.getFilesByName(VENUE_GAP_SHEET_NAME);var ss;if(todoIter.hasNext()){ss=SpreadsheetApp.openById(todoIter.next().getId());ss.getSheets()[0].clearContents();}else{ss=SpreadsheetApp.create(VENUE_GAP_SHEET_NAME);var file=DriveApp.getFileById(ss.getId());folder.addFile(file);try{DriveApp.getRootFolder().removeFile(file);}catch(e){}}var sheet=ss.getSheets()[0];sheet.setName('Unregistered Venues');var headers=['Venue Name','City','Region','Sources','Event Count','Genre','Notes'];sheet.getRange(1,1,1,headers.length).setValues([headers]);var hRange=sheet.getRange(1,1,1,headers.length);hRange.setBackground('#1a1a2e');hRange.setFontColor('#e8ff47');hRange.setFontWeight('bold');sheet.setFrozenRows(1);var rows=gaps.map(function(g){return[g.display,g.city,g.region,Object.keys(g.sources).join(', '),g.count,'',''];});if(rows.length)sheet.getRange(2,1,rows.length,headers.length).setValues(rows);var validGenres=Object.values(SG2G).filter(function(v,i,a){return a.indexOf(v)===i;}).sort();sheet.getRange(2,6,Math.max(rows.length,1),1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(validGenres,true).setAllowInvalid(true).build());[260,140,160,100,90,160,260].forEach(function(w,i){sheet.setColumnWidth(i+1,w);});Logger.log('extractVenueGaps complete: '+gaps.length+' venues. Sheet: '+ss.getUrl());}

function extractTaxonomyGaps(eventsIn,taxonomyIn){Logger.log('extractTaxonomyGaps: starting');const fromBuild=Array.isArray(eventsIn);const events=fromBuild?eventsIn:readMergedEvents_();if(!events)return;const folder=DriveApp.getFolderById(FOLDER_ID);const taxonomy=(fromBuild&&taxonomyIn)||loadTaxonomy();const junkTags={};const taxIter=folder.getFilesByName(TAXONOMY_SHEET_NAME);if(taxIter.hasNext()){const ss=SpreadsheetApp.openById(taxIter.next().getId());const tagSheet=ss.getSheetByName('Tag Mapping')||ss.getSheets()[0];const tagRows=tagSheet.getDataRange().getValues();const numCols=tagRows[0]?tagRows[0].length:0;const subColIdx=(numCols>=3)?1:-1,topColIdx=(numCols>=3)?2:1;for(var i=1;i<tagRows.length;i++){var tag=String(tagRows[i][0]||'').trim().toLowerCase(),sub=subColIdx>=0?String(tagRows[i][subColIdx]||'').trim():'',top=String(tagRows[i][topColIdx]||'').trim();if(tag&&!sub&&!top)junkTags[tag]=true;}}var gapMap={};events.forEach(function(ev){(ev.sg||[]).forEach(function(rawTag){var tag=String(rawTag||'').trim().toLowerCase();if(!tag)return;if(taxonomy[tag]||junkTags[tag])return;var matched=false,keys=Object.keys(taxonomy);for(var k=0;k<keys.length;k++){if(tag.indexOf(keys[k])!==-1||keys[k].indexOf(tag)!==-1){matched=true;break;}}if(matched)return;if(!gapMap[tag])gapMap[tag]={count:0,firstEventDate:ev.d||'',firstVenue:ev.v||'',source:ev.s||''};gapMap[tag].count++;});});var gaps=Object.keys(gapMap).map(function(t){return{tag:t,count:gapMap[t].count,firstEventDate:gapMap[t].firstEventDate,firstVenue:gapMap[t].firstVenue,source:gapMap[t].source};});gaps.sort(function(a,b){return b.count-a.count;});Logger.log('Found '+gaps.length+' unmapped tags');var todoIter=folder.getFilesByName(TAXONOMY_GAP_SHEET_NAME);var ss;if(todoIter.hasNext()){ss=SpreadsheetApp.openById(todoIter.next().getId());}else{ss=SpreadsheetApp.create(TAXONOMY_GAP_SHEET_NAME);var file=DriveApp.getFileById(ss.getId());folder.addFile(file);try{DriveApp.getRootFolder().removeFile(file);}catch(e){}}var sheet=ss.getSheets()[0];sheet.clear();var taxRows=[['Tag','Occurrences','First Seen Date','First Seen Venue','Source','Suggested Subgenre','Suggested Top-Level','Notes']];if(gaps.length===0){taxRows.push(['(no unmapped tags)','','','','','','','']);sheet.getRange(1,1,2,8).setValues(taxRows);Logger.log('extractTaxonomyGaps: clean');return;}gaps.forEach(function(g){taxRows.push([g.tag,g.count,g.firstEventDate,g.firstVenue,g.source,'','','']);});sheet.getRange(1,1,taxRows.length,8).setValues(taxRows);styleHeader(sheet,8);sheet.setFrozenRows(1);[220,90,110,200,80,180,180,260].forEach(function(w,i){sheet.setColumnWidth(i+1,w);});Logger.log('extractTaxonomyGaps complete: '+gaps.length+' tags. Sheet: '+ss.getUrl());}

function validRegions(){const regions=[''];REGION_MAP.forEach(function(entry){regions.push(entry[1]);});return regions;}

const REGION_MAP = [
  [['san francisco','sf','soma','mission','castro','haight','richmond district','sunset','noe valley','fillmore','tenderloin','south of market'],'SF'],
  [['oakland','berkeley','alameda','emeryville','el cerrito','richmond','albany','kensington','piedmont','castro valley','san lorenzo','hayward','fremont','san leandro','union city','newark','livermore','pleasanton','dublin','concord','walnut creek','pleasant hill','antioch','pittsburg','brentwood','orinda','moraga','lafayette'],'East Bay'],
  [['san jose','palo alto','sunnyvale','campbell','santa clara','milpitas','cupertino','los altos','mountain view','menlo park','redwood city','stanford','san mateo','woodside','los gatos','morgan hill','gilroy','milpitas','saratoga','pacifica','half moon bay'],'Peninsula/South Bay'],
  [['marin','novato','sebastopol','santa rosa','petaluma','san rafael','corte madera','mill valley','nicasio','sausalito','bolinas','fairfax','san anselmo','tiburon','inverness','point reyes','vallejo','fairfield','benicia','cotati','monte rio','guerneville','forestville'],'North Bay'],
  [['sacramento','west sacramento','davis','folsom','roseville','elk grove','rancho cordova'],'Sacramento'],
  [['santa cruz','capitola','felton','soquel','aptos'],'Santa Cruz'],
  [['fresno'],'Fresno'],
  [['chico'],'Chico'],
  [['american canyon','napa','sonoma'],'Napa/Sonoma'],
  [['modesto','stockton','turlock','merced','atwater'],'Central Valley'],
  [['los angeles','long beach'],'Los Angeles'],
  // v2.29: catch-all for a known city that matches nothing above (Tahoe, etc.).
  // No keywords: cityToRegion returns it as the fallback. Must stay last.
  [[],'Out of Area'],
];
const OUT_OF_AREA_REGION = 'Out of Area';

// ─── Web App endpoints ────────────────────────────────────────────────────────
function doGet(e){try{if(e&&e.parameter&&e.parameter.docs==='sync')return jsonResponse(publicDocsRequest_());const docName=feedDocForRequest_(e&&e.parameter);let text=readJsonFile(docName);if(!text&&docName!==OUTPUT_DOC_NAME)text=readJsonFile(OUTPUT_DOC_NAME);if(!text)return ContentService.createTextOutput(JSON.stringify({error:'bay_shows_merged not found'})).setMimeType(ContentService.MimeType.JSON);return ContentService.createTextOutput(text).setMimeType(ContentService.MimeType.JSON);}catch(err){return ContentService.createTextOutput(JSON.stringify({error:err.toString()})).setMimeType(ContentService.MimeType.JSON);}}

function doPost(e){try{var body;try{body=JSON.parse(e.postData.contents);}catch(pe){return jsonResponse({ok:false,error:'Invalid JSON'});}var token=body.token;if(!token)return jsonResponse({ok:false,error:'Missing auth token'});var tokenRes;try{tokenRes=UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?access_token='+encodeURIComponent(token),{muteHttpExceptions:true});}catch(fe){return jsonResponse({ok:false,error:'Token verification failed'});}if(tokenRes.getResponseCode()!==200)return jsonResponse({ok:false,error:'Invalid or expired token'});var tokenInfo;try{tokenInfo=JSON.parse(tokenRes.getContentText());}catch(te){return jsonResponse({ok:false,error:'Token parse error'});}var submitterEmail=(tokenInfo.email||'').toLowerCase().trim();if(!submitterEmail)return jsonResponse({ok:false,error:'Could not determine submitter email'});if(!isEmailAllowed(submitterEmail))return jsonResponse({ok:false,error:'Not authorized.'});var type=(body.type||'add').toLowerCase().trim();if(['add','edit','cancel'].indexOf(type)===-1)return jsonResponse({ok:false,error:'Invalid type: must be add, edit, or cancel'});var ev=body.event||{};if(type==='add'&&!ev.d&&(!ev.a&&!ev.v))return jsonResponse({ok:false,error:'Missing required fields for add: date + artist or venue'});if((type==='edit'||type==='cancel')&&!ev.event_id)return jsonResponse({ok:false,error:'Missing event_id for '+type});var id='uc-'+type+'-'+formatLocalDate(new Date())+'-'+Utilities.getUuid().substring(0,8);if(type==='add'&&/^uc-add-\d{4}-\d{2}-\d{2}-[0-9a-f]{8}$/.test(String(body.id||'')))id=body.id;var now=new Date().toISOString();var added=appendUserChange({type:type,event_id:type==='add'?id:String(ev.event_id||'').trim(),d:String(ev.d||'').trim(),v:String(ev.v||'').trim(),a:String(ev.a||'').trim(),t:String(ev.t||'').trim(),tStart:String(ev.tStart||'').trim(),tEnd:String(ev.tEnd||'').trim(),g:String(ev.g||'').trim(),p:String(ev.p||'').trim(),age:String(ev.age||'').trim(),lk:String(ev.lk||'').trim(),n:String(ev.n||'').trim().substring(0,500),submittedBy:submitterEmail,submittedAt:now,approved:'TRUE',rebuilt:'',et:userEventType_(ev.et),so:userSoldOut_(ev.so)});if(!added)return jsonResponse({ok:true,id:id,type:type,duplicate:true});Logger.log('doPost: '+type+' from '+submitterEmail+(type==='add'?' id='+id:' target='+ev.event_id)+(ev.a?' artist='+ev.a:'')+(ev.v?' venue='+ev.v:''));return jsonResponse({ok:true,id:id,type:type,submittedBy:submitterEmail});}catch(globalErr){Logger.log('doPost: unexpected error: '+globalErr);return jsonResponse({ok:false,error:'Server error: '+globalErr.message});}}

function jsonResponse(obj){return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);}

function isEmailAllowed(email){var folder=DriveApp.getFolderById(FOLDER_ID);var iter=folder.getFilesByName(ALLOWLIST_SHEET_NAME);if(!iter.hasNext()){Logger.log('WARNING: '+ALLOWLIST_SHEET_NAME+' not found');return false;}var sheet=SpreadsheetApp.openById(iter.next().getId()).getSheets()[0];var data=sheet.getDataRange().getValues();var norm=email.toLowerCase().trim();for(var i=1;i<data.length;i++){if(String(data[i][0]||'').toLowerCase().trim()===norm)return true;}return false;}

function openUserChangesSheet_(){var folder=DriveApp.getFolderById(FOLDER_ID);var iter=folder.getFilesByName(USER_CHANGES_SHEET_NAME);var ss;if(iter.hasNext()){ss=SpreadsheetApp.openById(iter.next().getId());}else{Logger.log('appendUserChange: sheet not found — auto-creating.');ss=SpreadsheetApp.create(USER_CHANGES_SHEET_NAME);var file=DriveApp.getFileById(ss.getId());folder.addFile(file);try{DriveApp.getRootFolder().removeFile(file);}catch(e){}ss.getSheets()[0].appendRow(USER_CHANGES_COLS);ss.getSheets()[0].setFrozenRows(1);}return ss.getSheets()[0];}
// Adds one row. Returns false, adding nothing, when it is an 'add' whose event_id
// already has an add row: a retry of a request that did get through (v2.70). The
// lock covers a retry that arrives while the first request is still running; if it
// can't be had the row is added anyway, since the app can't see a refusal.
function appendUserChange(ev){
  var lock=LockService.getScriptLock(),locked=lock.tryLock(20000);
  if(!locked)Logger.log('appendUserChange: no lock after 20 s, going on without it');
  try{
    var sheet=openUserChangesSheet_();
    var data=sheet.getDataRange().getValues(),head=data[0].map(function(h){return String(h).trim();});
    if(ev.type==='add'){
      var ti=head.indexOf('type'),ii=head.indexOf('event_id');
      if(data.slice(1).some(function(row){return String(row[ti]||'add').trim().toLowerCase()==='add'&&String(row[ii]).trim()===ev.event_id;})){Logger.log('appendUserChange: '+ev.event_id+' is already in the sheet, skipped');return false;}
    }
    // Sheets made before v2.71 have no 'et' column, before v2.90 no 'so'.
    ['et','so'].forEach(function(col){if(ev[col]&&head.indexOf(col)===-1){sheet.getRange(1,head.length+1).setValue(col);head.push(col);}});
    sheet.appendRow(head.map(function(col){return ev[col]!==undefined?ev[col]:'';}));
    SpreadsheetApp.flush();
    return true;
  }finally{if(locked)lock.releaseLock();}
}

// v2.42: date/time cells are read in the SHEET's time zone, not the script's.
// Local getters (getDate/getHours) are only right while both zones match
// (today both are America/Los_Angeles), and time-only cells sit on 1899-12-30,
// before standard time zones, where local-getter results depend on the runtime.
// Utilities.formatDate with the sheet's zone is Google's documented way.
function sheetCellDate_(val,tz){if(!(val instanceof Date))return String(val||'').trim();return Utilities.formatDate(val,tz,'yyyy-MM-dd');}
function sheetCellTime_(val,tz){if(!(val instanceof Date))return String(val||'').trim();
  var hm=Utilities.formatDate(val,tz,'HH:mm').split(':'),h=+hm[0],m=+hm[1],ampm=h>=12?'pm':'am',h12=h%12||12;return h12+(m?':'+pad2(m):'')+ampm;}
function loadUserChanges(today){var folder=DriveApp.getFolderById(FOLDER_ID);var iter=folder.getFilesByName(USER_CHANGES_SHEET_NAME);if(!iter.hasNext()){Logger.log('loadUserChanges: '+USER_CHANGES_SHEET_NAME+' not found');
return{adds:[],edits:{},cancels:{},sheet:null,rowMap:{}};}
var sheet=SpreadsheetApp.openById(iter.next().getId()).getSheets()[0];
var data=sheet.getDataRange().getValues();if(data.length<2)
return{adds:[],edits:{},cancels:{},sheet:sheet,rowMap:{}};
var ssTz=sheet.getParent().getSpreadsheetTimeZone()||Session.getScriptTimeZone();
var header=data[0].map(function(h){return String(h).trim();});
var idxOf=function(col){return header.indexOf(col);};
function sheetDate(val){return sheetCellDate_(val,ssTz);}
function sheetTime(val){return sheetCellTime_(val,ssTz);}
  var adds=[],edits={},cancels={},rowMap={}, skippedPast=0;
  for(var i=1;i<data.length;i++){var row=data[i];var approvedRaw=row[idxOf('approved')];var approved=(approvedRaw===true||String(approvedRaw||'').trim().toUpperCase()==='TRUE');if(!approved)continue;var type=String(row[idxOf('type')]||'add').trim().toLowerCase();var rebuiltRaw=row[idxOf('rebuilt')];var rebuilt=sheetDate(rebuiltRaw);var pending=!rebuilt;var submittedBy=String(row[idxOf('submittedBy')]||'').trim();var submittedAt=String(row[idxOf('submittedAt')]||'').trim();rowMap[i+1]=true;if(type==='add'){var date=sheetDate(row[idxOf('d')]);if(!date||date<today)continue;var artistRaw=String(row[idxOf('a')]||'').trim();var bands=artistRaw?artistRaw.split(/\s*[,\/+]\s*/).map(function(s){return s.trim();}).filter(Boolean):[];var stableId=String(row[idxOf('event_id')]||'').trim()||('uc-add-'+i);adds.push({date:date,venue:String(row[idxOf('v')]||'').trim(),bands:bands,t:sheetTime(row[idxOf('t')]),tStart:sheetTime(row[idxOf('tStart')]),tEnd:sheetTime(row[idxOf('tEnd')]),meta:(row[idxOf('p')]?'Price: '+row[idxOf('p')]+'. ':'')+(row[idxOf('age')]?row[idxOf('age')]+'. ':'')+(row[idxOf('n')]?row[idxOf('n')]:''),lk:String(row[idxOf('lk')]||'').trim(),lk_label:'',_source:'community',_communityId:stableId,_communityGenre:String(row[idxOf('g')]||'').trim(),_communityType:userEventType_(row[idxOf('et')]),_pending:pending});
} else if (type === 'edit') {
  var eid = String(row[idxOf('event_id')]||'').trim();
  if (!eid) continue;
  // Skip edits targeting system-generated event IDs whose date is already past.
  // (uc-* IDs embed submission date, not event date — exempt from this filter.)
  if (!/^uc-/.test(eid)) {
    var idDateM = eid.match(/-(\d{4}-\d{2}-\d{2})-/);
    if (idDateM && idDateM[1] < today) { skippedPast++; continue; }
  }
  var fields={};var fmap={d:'d',v:'v',a:'a',t:'t',tStart:'tStart',tEnd:'tEnd',g:'g',p:'p',age:'age',lk:'lk',n:'n'};Object.keys(fmap).forEach(function(col){var val=row[idxOf(col)];var str=(col==='t'||col==='tStart'||col==='tEnd')?sheetTime(val):(col==='d'?sheetDate(val):String(val||'').trim());if(str)fields[fmap[col]]=str;});var userEt=userEventType_(row[idxOf('et')]);if(userEt)fields.et=userEt;var userSo=userSoldOut_(row[idxOf('so')]);if(userSo){fields.so=userSo;fields.soAt=submittedAt;}if(Object.keys(fields).length===0)continue;if(edits[eid])fields=Object.assign({},edits[eid].fields,fields);edits[eid]={fields:fields,submittedBy:submittedBy,submittedAt:submittedAt,rowIndex:i+1,pending:pending};
  } else if (type === 'cancel') {
  var cid = String(row[idxOf('event_id')]||'').trim();
  if (!cid) continue;
  if (!/^uc-/.test(cid)) {
    var cidDateM = cid.match(/-(\d{4}-\d{2}-\d{2})-/);
    if (cidDateM && cidDateM[1] < today) { skippedPast++; continue; }
  }
    cancels[cid]={submittedBy:submittedBy,submittedAt:submittedAt,rowIndex:i+1,pending:pending};}}
    Logger.log('loadUserChanges: ' + adds.length + ' adds, ' + Object.keys(edits).length +
  ' edits, ' + Object.keys(cancels).length + ' cancels' +
  (skippedPast ? ' (' + skippedPast + ' past-date edits/cancels skipped)' : ''));
    return{adds:adds,edits:edits,cancels:cancels,sheet:sheet,rowMap:rowMap};}

function testLoadUserChanges(){var today=formatLocalDate(new Date());var result=loadUserChanges(today);Logger.log('adds: '+result.adds.length);result.adds.forEach(function(ev){Logger.log('id='+ev._communityId+' | artist='+ev.bands.join(',')+' | venue='+ev.venue);});Logger.log('edits: '+Object.keys(result.edits).length);Logger.log('cancels: '+Object.keys(result.cancels).length);}

// v2.102: who sent a change stays in the sheet and the log. Events go into the
// public feed, so no email address may be put on them (feed-privacy.test.js).
function applyUserChanges(appEvents, edits, cancels) {
  var editCount = 0, cancelCount = 0;
  var editMatched = {}, cancelMatched = {};

  appEvents.forEach(function(ev) {
    var id = ev.id;
    if (cancels[id]) {
      ev._cancelled    = true;
      ev._cancelPending = cancels[id].pending;
      cancelCount++;
      cancelMatched[id] = true;
    }
    if (edits[id]) {
      var f = edits[id].fields;
      if (f.d)   ev.d      = f.d;
      if (f.v && f.v !== ev.v) { ev.v = f.v; delete ev.vg; delete ev.vs; }   // the old venue's default and size
      if (f.a)   ev.a      = f.a.split(/\s*,\s*/).map(function(s) { return s.trim(); }).filter(Boolean);
      if (f.t)   ev.t      = f.t;
      if (f.tStart) ev.t_show = f.tStart;
      if (f.tEnd)   ev.te  = f.tEnd;
      if (f.g)   { ev.g    = [f.g]; delete ev.gv; }
      if (f.p)   ev.p      = f.p;
      if (f.age) ev.age    = f.age;
      if (f.lk)  ev.lk     = f.lk;
      if (f.n)   ev.n      = [f.n];
      if (f.et)  setUserEventType_(ev, f.et);
      // Unless the source sold out / got tickets back after the edit (index.html withSoldOutMark).
      if (f.so && !(Date.parse((f.so === 'yes' ? ev.ra : ev.sot) || '') > Date.parse(f.soAt))) {
        ev.so = f.so === 'yes';
        if (ev.so) delete ev.ra; else delete ev.sot;
      }
      ev._edited    = true;
      ev._editPending = edits[id].pending;
      editCount++;
      editMatched[id] = true;
    }
  });

  // Log unmatched edits — these are silently dropped without this
  Object.keys(edits).forEach(function(id) {
    if (!editMatched[id]) {
      Logger.log('applyUserChanges: UNMATCHED edit — event_id="' + id +
                 '" submitted by ' + edits[id].submittedBy +
                 ' on ' + edits[id].submittedAt +
                 '. Event not found in merged set — wrong ID, past event, or source no longer listing.');
    }
  });

  // Log unmatched cancels
  Object.keys(cancels).forEach(function(id) {
    if (!cancelMatched[id]) {
      Logger.log('applyUserChanges: UNMATCHED cancel — event_id="' + id +
                 '" submitted by ' + cancels[id].submittedBy +
                 '. Event not found in merged set — wrong ID or already gone.');
    }
  });

  Logger.log('applyUserChanges: ' + editCount + ' edits applied, ' + cancelCount + ' cancels applied');
}

function stampRebuiltDates(sheet,today){if(!sheet){Logger.log('stampRebuiltDates: no sheet reference, skipping');return;}var data=sheet.getDataRange().getValues();var header=data[0].map(function(h){return String(h).trim();});var rebuiltColIdx=header.indexOf('rebuilt'),approvedColIdx=header.indexOf('approved');if(rebuiltColIdx<0){Logger.log('stampRebuiltDates: rebuilt column not found');return;}var updates=0;for(var i=1;i<data.length;i++){var approvedRaw=data[i][approvedColIdx];var approved=(approvedRaw===true||String(approvedRaw||'').trim().toUpperCase()==='TRUE');if(!approved)continue;var existing=data[i][rebuiltColIdx];var existingStr=(existing instanceof Date)?formatLocalDate(existing):String(existing||'').trim();if(!existingStr){sheet.getRange(i+1,rebuiltColIdx+1).setValue(today);updates++;}}Logger.log('stampRebuiltDates: stamped '+updates+' rows with '+today);}

function setupUserChangesSheet(){var folder=DriveApp.getFolderById(FOLDER_ID);var iter=folder.getFilesByName(USER_CHANGES_SHEET_NAME);if(iter.hasNext()){Logger.log('setupUserChangesSheet: '+USER_CHANGES_SHEET_NAME+' already exists — skipped');return;}var ss=SpreadsheetApp.create(USER_CHANGES_SHEET_NAME);var file=DriveApp.getFileById(ss.getId());folder.addFile(file);try{DriveApp.getRootFolder().removeFile(file);}catch(e){}var sheet=ss.getSheets()[0];sheet.appendRow(USER_CHANGES_COLS);styleHeader(sheet,USER_CHANGES_COLS.length);sheet.setFrozenRows(1);var validGenres=Object.values(SG2G).filter(function(v,i,a){return a.indexOf(v)===i;}).sort();var typeColIdx=USER_CHANGES_COLS.indexOf('type')+1,genreColIdx=USER_CHANGES_COLS.indexOf('g')+1,approvedColIdx=USER_CHANGES_COLS.indexOf('approved')+1;sheet.getRange(2,typeColIdx,1000,1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['add','edit','cancel'],true).setAllowInvalid(false).build());sheet.getRange(2,genreColIdx,1000,1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(validGenres,true).setAllowInvalid(true).build());sheet.getRange(2,approvedColIdx,1000,1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['TRUE','FALSE'],true).build());var widths={type:70,event_id:260,d:100,v:200,a:250,t:80,tStart:80,tEnd:80,g:150,p:80,age:70,lk:220,n:260,submittedBy:200,submittedAt:180,approved:80,rebuilt:100};USER_CHANGES_COLS.forEach(function(col,i){sheet.setColumnWidth(i+1,widths[col]||120);});Logger.log('setupUserChangesSheet: created '+USER_CHANGES_SHEET_NAME+' ('+ss.getUrl()+')');}

function migrateFromCommunitySheet(){var folder=DriveApp.getFolderById(FOLDER_ID);var srcIter=folder.getFilesByName(COMMUNITY_SHEET_NAME);if(!srcIter.hasNext()){Logger.log('migrateFromCommunitySheet: '+COMMUNITY_SHEET_NAME+' not found — nothing to migrate');return;}var srcSheet=SpreadsheetApp.openById(srcIter.next().getId()).getSheets()[0];var srcData=srcSheet.getDataRange().getValues();if(srcData.length<2){Logger.log('migrateFromCommunitySheet: no data rows in '+COMMUNITY_SHEET_NAME);return;}var srcHeader=srcData[0].map(function(h){return String(h).trim();});function srcIdx(col){return srcHeader.indexOf(col);}var dstIter=folder.getFilesByName(USER_CHANGES_SHEET_NAME);if(!dstIter.hasNext()){Logger.log('migrateFromCommunitySheet: '+USER_CHANGES_SHEET_NAME+' not found — run setupUserChangesSheet() first');return;}var dstSheet=SpreadsheetApp.openById(dstIter.next().getId()).getSheets()[0];var migrated=0;for(var i=1;i<srcData.length;i++){var row=srcData[i];var approvedRaw=row[srcIdx('approved')];var approved=(approvedRaw===true||String(approvedRaw||'').trim().toUpperCase()==='TRUE');var newRow=USER_CHANGES_COLS.map(function(col){switch(col){case 'type':return 'add';case 'event_id':return '';case 'd':return row[srcIdx('d')]||'';case 'v':return row[srcIdx('v')]||'';case 'a':return row[srcIdx('a')]||'';case 't':return row[srcIdx('t')]||'';case 'tStart':return '';case 'tEnd':return '';case 'g':return row[srcIdx('g')]||'';case 'p':return row[srcIdx('p')]||'';case 'age':return row[srcIdx('age')]||'';case 'lk':return row[srcIdx('lk')]||'';case 'n':return row[srcIdx('n')]||'';case 'submittedBy':return row[srcIdx('submittedBy')]||'';case 'submittedAt':return row[srcIdx('submittedAt')]||'';case 'approved':return approved?'TRUE':'FALSE';case 'rebuilt':return '';default:return '';}});dstSheet.appendRow(newRow);migrated++;}Logger.log('migrateFromCommunitySheet: migrated '+migrated+' rows. '+COMMUNITY_SHEET_NAME+' is unchanged.');}

// ─── buildBayShows (v2.24) ────────────────────────────────────────────────────
// MB enrichment removed — build reads mbCache only, never writes.
// All MB lookups run in backfillMusicBrainz() on its own 4-hour trigger.
// v2.62: runs several times a day from triggers kept by ensureBuildSchedule_
// (Schedule.js). e = the trigger event (undefined from the editor).
function buildBayShows(e) {
  if (buildOverBudget_(e)) return;
  var t0 = Date.now();
  try { buildBayShowsRun_(); }
  finally {
    if (isTriggeredRun_(e)) recordTriggerRuntime_('build', Date.now() - t0);
    removeRetiredTriggers_();
    ensureBuildSchedule_();
  }
}

function buildBayShowsRun_() {
  const buildStartMs = Date.now();
  const today = formatLocalDate(new Date());
  Logger.log('buildBayShows ' + BUILD_VERSION + ' start ' + today);

  // 1. Fetch sources
  const rlList        = fetchListRaw();   // v2.27: foopee (The List), riotlist fallback
  const hzHtml        = fetchUrl(HZ_URL);
  const yoshisHtml    = fetchUrl(YOSHIS_URL);
  const paramountHtml = fetchUrl(PARAMOUNT_URL);
  const tmEvents      = TM_API_KEY ? fetchTicketmaster() : null;
  const sgEvents      = SG_API_KEY ? fetchSeatgeek()     : null;
  const ebEvents      = EB_API_KEY ? fetchEventbrite()   : null;
  const eventimEvents = fetchEventim();
  const diceEvents    = fetchDice();
  const sjzEvents = fetchSjzFest();
  const venueSites    = fetchVenueSites_();   // v2.105, VenueSites.js. Never throws.

  // 1b. Log fetch results explicitly (v2.23)
  Logger.log('fetchUrl results: ' +
    'rl='       + (rlList.length ? rlList.length + 'ev' : 'FAIL') +
    ' hz='      + (hzHtml        ? hzHtml.length        + 'b' : 'FAIL') +
    ' yoshis='  + (yoshisHtml    ? yoshisHtml.length    + 'b' : 'FAIL') +
    ' paramount='+(paramountHtml ? paramountHtml.length + 'b' : 'FAIL'));

  if (!rlList.length && !hzHtml) {
    Logger.log('Both primary fetches failed – aborting');
    reportBuildAbort_('both primary fetches (The List and 19hz) failed');
    return;
  }

  // 2. Parse primary sources
  const rlRaw        = rlList.length ? consolidateRiotlist(rlList) : [];
  // v2.29: label The List events by origin (feed s:"foopee"). Event ids keep the
  // historical "riotlist-" prefix (assignEventIds), so saved tags/edits still match.
  rlRaw.forEach(function(ev) { ev._listOrigin = rlList.origin || 'riotlist'; });
  const hzParsed     = hzHtml        ? parse19hz(hzHtml)             : { oneOff: [], recurring: [] };
  // v2.41: runs get their real nights from each run's detail page (Yoshis.js).
  const yoshisRaw    = yoshisHtml    ? fetchYoshisRuns_(parseYoshis(yoshisHtml)) : [];
  const paramountRaw = paramountHtml ? parseParamount(paramountHtml) : [];
  if (paramountHtml && paramountHtml.length > 10000 && paramountRaw.length === 0) {
    Logger.log('WARNING: parseParamount returned 0 events despite ' +
               paramountHtml.length + 'b of content — site HTML structure ' +
               'may have changed. parseParamount keys on /events/detail/ links + "Mon. D | YYYY" dates.');
  }
  const tmRaw        = tmEvents      ? tmEvents : [];
  const sgRaw        = sgEvents      ? sgEvents : [];
  const hzRaw        = hzParsed.oneOff;
  const ebRaw        = ebEvents      ? ebEvents      : [];
  const eventimRaw   = eventimEvents ? eventimEvents : [];
  const diceRaw      = diceEvents    ? diceEvents    : [];

  // 2b. Load user changes
  const userChanges  = loadUserChanges(today);
  const communityRaw = userChanges.adds;

  Logger.log('Parsed rl:' + rlRaw.length + ' hz:' + hzRaw.length + ' hz-rec:' + hzParsed.recurring.length +
    ' yoshis:' + yoshisRaw.length + ' paramount:' + paramountRaw.length +
    ' tm:' + tmRaw.length + ' sg:' + sgRaw.length +
    ' eb:' + ebRaw.length + ' eventim:' + eventimRaw.length +
    ' dice:' + diceRaw.length +
    ' adds:' + communityRaw.length +
    ' edits:' + Object.keys(userChanges.edits).length +
    ' cancels:' + Object.keys(userChanges.cancels).length +
    ' sjz:' + sjzEvents.length + ' venue-sites:' + venueSites.events.length);

  // 3. Load metadata, caches, registries
  const meta           = loadMeta();
  const mbCache        = loadMbCache();    // READ-ONLY in v2.22
  // v2.97: before the app's link fixes, so "wrong artist" still wins.
  try { Logger.log('Matches reused from another spelling: ' + mbReuseMatches_(mbCache, Object.keys(mbCache))); }
  catch (e) { Logger.log('mbReuseMatches_ failed: ' + e); }
  const venueRegistry  = loadVenueRegistry();
  const recurringStore = loadRecurring();
  const overrides      = loadOverrides();
  // v2.57: links fixed in the app (owner's Drive) go on top of the sheet's.
  try {
    var appFixes = readOwnerJson_(ARTIST_FIXES_FILE), nFix = applyAppLinkFixes_(overrides, appFixes);
    var nOld = mbDropReplaced_(mbCache, appFixes);  // v2.93
    if (nFix) Logger.log('App link fixes: ' + nFix + ' artists, ' + nOld + ' replaced matches dropped');
  }
  catch (e) { Logger.log('App link fixes not read: ' + e); }
  const taxonomy       = loadTaxonomy();
  // v2.56: subgenre chips also use the Tag Mapping sheet (MbGenres.js).
  var tagMapping = null;
  try { tagMapping = loadTagMapping_(); setActiveSubgenreMaps_(tagMapping); }
  catch (e) { Logger.log('loadTagMapping_ failed (subgenres use TAG_TO_SUBGENRE only): ' + e); }

  // 3b. Resolve Eventbrite DJ/live flags against MB cache
  ebApplyDjFlags(ebRaw, mbCache);

  // 4. Recurring lifecycle
  updateRecurringStore(recurringStore, hzParsed.recurring, today);
  const recurringExpanded = expandRecurring(recurringStore, today);

  // 5. Merge all sources
  const hzAll       = hzRaw.concat(recurringExpanded);
  const allVenueRaw = yoshisRaw.concat(paramountRaw)
                             .concat(tmRaw)
                             .concat(sgRaw)
                             .concat(ebRaw)
                             .concat(eventimRaw)
                             .concat(diceRaw)
                             .concat(sjzEvents)
                             .concat(venueSites.events);
  // v2.34: first-seen stamp for entries this build adds. None when the meta doc
  // came back empty (missing/corrupt): every event would look brand new.
  const metaWasEmpty = Object.keys(meta.events).length === 0;
  const fsStamp      = metaWasEmpty ? null : new Date(buildStartMs).toISOString();
  if (metaWasEmpty) Logger.log('buildBayShows: meta doc empty; new entries get no first-seen stamp this build');
  const merged      = mergeEvents(rlRaw, hzAll, today, meta, allVenueRaw, communityRaw, fsStamp);
  Logger.log('Merged: ' + merged.length + ' events');

  // 6. Classify (reads mbCache; does NOT write). v2.39: sold-out/price changes are
  //    tracked in each show's meta entry (Tickets.js), so meta is saved after this.
  const ticketIso = new Date(buildStartMs).toISOString();
  const appEvents = merged.map(function(ev) {
    const out = classifyEvent(ev, meta, mbCache, venueRegistry, overrides, taxonomy);
    const mk = eventMetaKey_(ev);
    return ticketTrack_(out, mk && meta.events[mk], ticketIso);
  });

  // 7. Persist metadata + recurring store
  pruneAndSaveMeta(meta);
  saveRecurring(recurringStore);

  // 7a. Act names in caps -> heading case (v2.96, NameCase.js). Before user edits,
  //     so names people typed stay as typed. Never throws.
  applyNameCase_(appEvents, mbCache);

  // 7b. Apply user edits and cancellations
  applyUserChanges(appEvents, userChanges.edits, userChanges.cancels);

  // 7c. One name per venue (v2.44, VenueNames.js): shows matched to a registry row
  //     with a Display Name are filed under it. Ids and meta keys were made above
  //     from the source's own name, so they don't move. Never throws.
  const venueAliases = applyCanonicalVenueNames_(appEvents, venueRegistry);

  // MB enrichment removed from buildBayShows in v2.22.
  // All lookups run in backfillMusicBrainz() on its own 4-hour trigger.

  // 8. Filter + sort
  // Count drops explicitly so the merged→written delta is traceable in logs.
  var pastCount      = appEvents.filter(function(ev) { return ev.d < today; }).length;
  var cancelledCount = appEvents.filter(function(ev) { return ev.d >= today && ev._cancelled; }).length;
  const future = appEvents.filter(function(ev) { return ev.d >= today && !ev._cancelled; });
  Logger.log('buildBayShows: ' + appEvents.length + ' classified → ' +
             pastCount + ' past-date + ' + cancelledCount + ' cancelled removed → ' +
             future.length + ' final events');
  future.sort(function(a, b) {
    if (a.d !== b.d) return a.d < b.d ? -1 : 1;
    return (a.v || '').localeCompare(b.v || '');
  });

  // 8b. Coordinates for venues the registry doesn't place (v2.38, Geocode.js). Never throws.
  geocodeMissingVenues_(future);

  // 9. Write venues meta
  const venuesMeta = buildVenuesMeta(venueRegistry);
  _trashGoogleDocIfExists(VENUES_META_DOC_NAME);
  writeJsonFile(VENUES_META_DOC_NAME, JSON.stringify({
    _meta: { built_at: new Date().toISOString(), venue_count: Object.keys(venuesMeta).length },
    venues: venuesMeta
  }));

  // 10. Taxonomy JSON (v2.28: moved ahead of the feed write so the feed can carry
  //     the genre/subgenre/region display lists; index.html keeps hardcoded fallbacks).
  var taxonomyLists = null;
  try { taxonomyLists = writeTaxonomyJSON(); }
  catch (e) { Logger.log('writeTaxonomyJSON failed (feed ships without taxonomy lists): ' + e); }
  // v2.56: MusicBrainz genres the app offers per subgenre pill (taxonomy.mb).
  if (taxonomyLists && tagMapping) {
    try {
      var mbGenreList = loadMbGenres_();
      var mbChoices = mbTagChoices_(tagMapping.tagToSub, mbGenreList);
      if (Object.keys(mbChoices).length) taxonomyLists.mb = mbChoices;
      var mbTops = mbTopChoices_(tagMapping.topOnly, mbGenreList);
      if (Object.keys(mbTops).length) taxonomyLists.mbTop = mbTops;
    } catch (e) { Logger.log('mbTagChoices_ failed (no MB tag picker this build): ' + e); }
  }
  // v2.86: which subgenre each listing tag belongs to, for the app's filter.
  if (taxonomyLists) {
    try { taxonomyLists.tagSub = feedTagSubgenres_(future, tagMapping, taxonomyLists.subgenresByTop); }
    catch (e) { Logger.log('feedTagSubgenres_ failed (the subgenre filter matches exact names only): ' + e); }
  }
  const regionList = feedRegionList_(future);

  // 11. Write merged events
  const feedObj = {
    _meta: {
      built_at:         new Date().toISOString(),
      build_hours:      buildHoursForFeed_(),
      event_count:      future.length,
      rl_raw:           rlRaw.length,
      hz_raw:           hzRaw.length,
      hz_recurring:     recurringExpanded.length,
      time_diffs:       LAST_TIME_DIFFS_,
      yoshis_raw:       yoshisRaw.length,
      paramount_raw:    paramountRaw.length,
      ticketmaster_raw: tmRaw.length,
      seatgeek_raw:     sgRaw.length,
      eventbrite_raw:   ebRaw.length,
      eventim_raw:      eventimRaw.length,
      dice_raw:         diceRaw.length,
      venue_sites_raw:  venueSites.counts,
      user_adds:        communityRaw.length,
      user_edits:       Object.keys(userChanges.edits).length,
      user_cancels:     Object.keys(userChanges.cancels).length,
    },
    taxonomy: taxonomyLists && taxonomyLists.tops.length ? taxonomyLists : undefined,
    regions:  regionList,
    artistLinks: buildArtistLinksMap(mbCache, future, overrides, taxonomy),
    venueAliases: venueAliases,
    events: future,
  };
  const payload = JSON.stringify(feedObj);
  writeJsonFile(OUTPUT_DOC_NAME, payload);
  Logger.log('Done. Wrote ' + future.length + ' events (' + payload.length + ' chars)');

  // 11a. Compact feed + separate artist links for index.html v19.5+ (v2.31, FeedV2.js),
  //      pushed to the Worker edge copy (v2.32).
  const edgePush = writeFeedV2Docs_(feedObj);

  // 11b. Build health alerts (v2.29). null = source disabled (no API key).
  const healthCounts = {
    rl: rlRaw.length, hz: hzRaw.length, yoshis: yoshisRaw.length, paramount: paramountRaw.length,
    tm: tmEvents ? tmRaw.length : null, sg: sgEvents ? sgRaw.length : null,
    eb: ebEvents ? ebRaw.length : null, eventim: eventimRaw.length, dice: diceRaw.length,
    total: future.length, edge: edgePush
  };
  Object.keys(venueSites.counts).forEach(function(k) { healthCounts[k] = venueSites.counts[k]; });
  checkBuildHealth_(healthCounts);

  // 11c. Push alerts (v2.45, Push.js). Never throws. Before the digest (v2.48),
  //      so the digest can leave out what was just pushed.
  sendPushAlertsAfterBuild_(future, buildStartMs);

  // 11c'. Daily follow digest email (v2.35, Digest.js). Never throws.
  sendFollowDigestAfterBuild_(future, buildStartMs);

  // 11d. Shadow log of the unapplied "same venue, same time, no shared names"
  //      duplicate rule (v2.40, DedupeShadow.js). Merges nothing. Never throws.
  //      Skipped when the build already ran long, like the todo refresh below.
  var shadowPairs = null;
  if (Date.now() - buildStartMs <= TODO_INLINE_BUDGET_MS) shadowPairs = logDedupeShadowAfterBuild_(merged, appEvents, today, buildStartMs);
  else Logger.log('dedupeShadow: skipped, build ran long');

  // 11e. Per-day source counts for the Monday source health email (v2.43,
  //      WeeklyHealth.js). Never throws.
  recordSourceTrends_(healthCounts, {
    nocoord: future.filter(function(ev) { return ev.lat == null || ev.lat === '' || ev.lng == null || ev.lng === ''; }).length,
    dupes: shadowPairs
  });

  // 12. Stamp rebuilt dates on processed user changes rows
  stampRebuiltDates(userChanges.sheet, today);

  // 13. Refresh the triage todo sheets from this build's events (v2.28).
  refreshTodoSheetsAfterBuild_(future, venueRegistry, taxonomy, buildStartMs);

  // 14. Public user guide and change log (v2.76, PublicDocs.js). Never throws.
  //     Normally a no-op: publish-docs.yml has already copied them on merge.
  if (Date.now() - buildStartMs <= TODO_INLINE_BUDGET_MS) syncPublicDocsAfterBuild_();
}

// ─── Todo-sheet refresh (v2.28) ───────────────────────────────────────────────
// Apps Script kills a run at 6 min. The build takes ~2 min and the two extractors
// add roughly 10-30 s, so they normally run inline. If the build itself ran long,
// they're handed to a one-shot trigger instead so they get a fresh 6-min budget
// and can't take the feed write down with them (the feed is already written above).
const TODO_INLINE_BUDGET_MS = 4 * 60 * 1000;
const TODO_TRIGGER_FN = 'refreshTodoSheets';

function refreshTodoSheetsAfterBuild_(events, venueRegistry, taxonomy, buildStartMs) {
  var elapsed = Date.now() - buildStartMs;
  if (elapsed > TODO_INLINE_BUDGET_MS) {
    Logger.log('refreshTodoSheets: build took ' + Math.round(elapsed / 1000) + 's; deferring to a one-shot trigger');
    scheduleTodoRefresh_();
    return;
  }
  try { extractVenueGaps(events, venueRegistry); }
  catch (e) { Logger.log('extractVenueGaps failed after build: ' + e); }
  try { extractTaxonomyGaps(events, taxonomy); }
  catch (e) { Logger.log('extractTaxonomyGaps failed after build: ' + e); }
  Logger.log('refreshTodoSheets: done inline, build total ' + Math.round((Date.now() - buildStartMs) / 1000) + 's');
}

function scheduleTodoRefresh_() {
  try {
    ScriptApp.getProjectTriggers().forEach(function(t) {
      if (t.getHandlerFunction() === TODO_TRIGGER_FN) ScriptApp.deleteTrigger(t);
    });
    ScriptApp.newTrigger(TODO_TRIGGER_FN).timeBased().after(60 * 1000).create();
  } catch (e) { Logger.log('scheduleTodoRefresh_: could not create trigger: ' + e); }
}

// Entry point for the one-shot trigger, and safe to run by hand from the editor.
// Reads the last written feed, so it always reflects the most recent build.
function refreshTodoSheets() {
  ScriptApp.getProjectTriggers().forEach(function(t) {
    if (t.getHandlerFunction() === TODO_TRIGGER_FN) ScriptApp.deleteTrigger(t);
  });
  extractVenueGaps();
  extractTaxonomyGaps();
}

// Regions actually present in this build, in REGION_MAP order, with event counts.
// index.html uses this for the region chips and header cycle.
function feedRegionList_(events) {
  var counts = {};
  events.forEach(function(ev) { if (ev.r) counts[ev.r] = (counts[ev.r] || 0) + 1; });
  var out = [];
  REGION_MAP.forEach(function(entry) {
    var id = entry[1];
    if (counts[id]) { out.push({ id: id, count: counts[id] }); delete counts[id]; }
  });
  Object.keys(counts).sort().forEach(function(id) { out.push({ id: id, count: counts[id] }); });
  return out;
}

function buildVenuesMeta(venueRegistry){var meta={};Object.keys(venueRegistry).forEach(function(key){var entry=venueRegistry[key];if(!entry||!entry.location)return;var loc=entry.location;if(!loc.address&&!loc.lat)return;meta[key]={address:loc.address||'',city:loc.city||'',state:loc.state||'',zip:loc.zip||'',lat:loc.lat||null,lng:loc.lng||null,region:entry.regionOverride||'',website:entry.website||''};});return meta;}

// ─── mergeEvents ─────────────────────────────────────────────────────────────
// Precedence: The List (rl) > 19hz > venue sources (Yoshi's, Paramount, TM, SG,
// EB, Eventim, DICE, SJZ, VenueSites.js, in that order) > community adds.
// v2.36: besides the original exact keys (date|venueSlug for The List, date|venue|
// first 15 chars of the first act for the rest), a listing is also dropped when
// dedupeFind (Dedupe.js) says it is the same show as one already kept: same
// dedupe venue key, a shared act name, start times within 90 min. 19hz recurring
// placeholders are dropped when a one-off 19hz listing is the same show. A dropped
// copy's ticket link fills the kept show's when it has none, its id goes on the
// kept show's _aka (feed `aka`) so clients can move stars / hidden marks /
// calendar entries, and an earlier first-seen stamp carries over.
function mergeEvents(rlRaw,hzRaw,today,meta,allVenueRaw,communityRaw,fsStamp){
  const rlIndex={},rlNorm={};
  rlRaw.forEach(function(ev){rlIndex[ev.date+'|'+venueSlug(ev.venue)]=ev;dedupeIndexAdd(rlNorm,ev);updateMeta(meta,metaKey('rl',ev),ev,today,fsStamp);});
  const out=rlRaw.slice();
  var timeDiffs=[],dropped=[],stats={hzNorm:0,hzRec:0,venueNew:0,rlWholeVenue:0,sameTime:0},sameTimeOn=dedupeSameTimeOn_(),sameTimeUsed=new Set();
  // keep: the listing that stays; dup: its second copy; isNew: true when the
  // pre-v2.36 rules would have kept dup (it had an id clients may hold).
  function absorb(keep,dup,isNew){copyTimes_(keep,dup);noteTicketTime_(keep,dup);if(!keep.lk&&dup.lk)keep.lk=dup.lk;if(ticketRawSoldOut_(dup))keep._soCopy=true;dropped.push({keep:keep,dup:dup,isNew:isNew});}
  var hzIndex={},hzNorm={};
  hzRaw.forEach(function(ev){
    const parsed=parse19hzTitle(ev.title);
    const matchKey=ev.date+'|'+venueSlug(parsed.venue);
    var rlEv=rlIndex[matchKey],isNew=false;
    if(!rlEv){rlEv=dedupeFind(rlNorm,ev);if(rlEv){isNew=true;stats.hzNorm++;}}
    if(!rlEv){
      var one=ev._recurring?dedupeFind(hzNorm,ev):null;
      if(one&&!one._recurring){stats.hzRec++;absorb(one,ev,true);}
      else{
        ev._parsed=parsed;out.push(ev);
        hzIndex[ev.date+'|'+venueSlug(parsed.venue)+'|'+slug((parsed.artists||[''])[0]||'').substring(0,15)]=ev;
        dedupeIndexAdd(hzNorm,ev);
      }
    }else{
      if(!rlEv.lk&&ev.lk)rlEv.lk=ev.lk;
      if(ticketRawSoldOut_(ev))rlEv._soCopy=true;   // v2.39: keep the copy's sold-out flag
      if(!rlEv._hzPromoter&&(ev.promoter||ev.area))rlEv._hzPromoter=ev.promoter||ev.area;
      if(!rlEv._hzTags&&parsed.genres&&parsed.genres.length)rlEv._hzTags=parsed.genres;
      if(isNew)absorb(rlEv,ev,true);
      else if(dedupeSameShow(rlEv,ev))copyTimes_(rlEv,ev);   // same venue alone could be a late club night
    }
    updateMeta(meta,metaKey('hz',ev),ev,today,fsStamp);
  });
  var venueIndex={},venueNorm={},hzDupes=0;
  function addVenueEvent(ev){
    var key=ev.date+'|'+venueSlug(ev.venue)+'|'+slug((ev.bands||[''])[0]).substring(0,15);
    var rlSame=rlIndex[ev.date+'|'+venueSlug(ev.venue)];
    var twin=dedupeFind(rlNorm,ev)||ticketFarTwin_(rlNorm,ev,allVenueRaw);
    if(twin){absorb(twin,ev,!rlSame&&!hzIndex[key]&&!venueIndex[key]);return;}
    if(ev._linkOnly)return;   // v2.85: only there to give a listed show its link
    // v2.85: "Hopmonk" + town has another slug than the venue's own source.
    if(!rlSame&&venueInTown_(ev.venue,ev._city))rlSame=(rlNorm[ev.date+'|'+dedupeInfo(ev).vk]||[])[0];
    if(rlSame){stats.rlWholeVenue++;return;}   // pre-v2.36 rule, unchanged: The List lists this venue tonight
    var h=hzIndex[key],isNew=false;
    if(!h){h=dedupeFind(hzNorm,ev);isNew=!!h;}
    if(!h&&sameTimeOn){h=dedupeFindSameTime19hz_(hzNorm,ev,sameTimeUsed);if(h){isNew=true;stats.sameTime++;}}   // v2.65
    if(h){hzDupes++;absorb(h,ev,isNew&&!venueIndex[key]);return;}
    var v=venueIndex[key];
    if(!v){v=dedupeFind(venueNorm,ev);isNew=!!v;}
    if(v){absorb(v,ev,isNew);return;}
    venueIndex[key]=ev;dedupeIndexAdd(venueNorm,ev);updateMeta(meta,metaKey('rl',ev),ev,today,fsStamp);out.push(ev);
  }
  (allVenueRaw||[]).forEach(addVenueEvent);
  if(hzDupes)Logger.log('mergeEvents: '+hzDupes+' venue-source events dropped as 19hz duplicates');
  var allIndex={};
  out.forEach(function(ev){
    var v=ev._parsed?ev._parsed.venue:(ev.venue||'');
    var b=ev._parsed?((ev._parsed.artists||[])[0]||''):((ev.bands||[])[0]||'');
    allIndex[ev.date+'|'+venueSlug(v)+'|'+slug(b).substring(0,15)]=true;
    allIndex[ev.date+'|'+venueSlug(v)]=true;
  });
  (communityRaw||[]).forEach(function(ev){
    var vSlug=venueSlug(ev.venue||''),bSlug=slug((ev.bands||[''])[0]||'').substring(0,15);
    if(allIndex[ev.date+'|'+vSlug])return;
    var key=ev.date+'|'+vSlug+'|'+bSlug;
    if(allIndex[key])return;
    allIndex[key]=true;updateMeta(meta,'comm|'+ev.date+'|'+vSlug+'|'+bSlug,ev,today,fsStamp);out.push(ev);
  });
  // Ids: copies dropped only by the v2.36 matching still count toward the "two shows
  // at this venue tonight" tiebreaker, so the kept show's id doesn't lose its suffix.
  var newDrops=dropped.filter(function(d){return d.isNew;});
  newDrops.forEach(function(d){if(d.dup.title!==undefined&&!d.dup._parsed)d.dup._parsed=parse19hzTitle(d.dup.title);});
  assignEventIds(out,newDrops.map(function(d){return d.dup;}),meta);
  var akaCount=0;
  newDrops.forEach(function(d){
    if(d.dup._id&&d.dup._id!==d.keep._id){d.keep._aka=d.keep._aka||[];if(d.keep._aka.indexOf(d.dup._id)===-1){d.keep._aka.push(d.dup._id);akaCount++;}}
    dedupeCarryFirstSeen_(meta,d.keep,d.dup);
  });
  stats.venueNew=newDrops.length-stats.hzNorm-stats.hzRec;
  Logger.log('mergeEvents: v2.36 matching dropped '+newDrops.length+' more copies ('+stats.hzNorm+' 19hz vs The List, '+
             stats.hzRec+' 19hz recurring, '+stats.venueNew+' venue sources); '+akaCount+' old ids passed on as aka; '+
             stats.rlWholeVenue+' venue-source listings dropped by the whole-venue rule for The List; '+stats.sameTime+' venue listings merged into a 19hz listing at the same time (v2.65)');
  out.forEach(function(ev){ticketTimeWins_(ev,timeDiffs);});
  if(timeDiffs.length)Logger.log('mergeEvents: '+timeDiffs.length+' start times taken from the ticket seller: '+timeDiffs.slice(0,40).join('; '));
  if(meta)LAST_TIME_DIFFS_=timeDiffs.slice(0,40);
  return out;
}

// v2.88: times on a raw (pre-classify) listing: {t, t_show, te}, '' when absent.
function rawTimes_(ev){
  if(ev.title!==undefined)return{t:ev.time_start||'',t_show:'',te:ev.time_end||''};
  return parseRlTimes(ev.meta||'');
}

// The kept listing takes a dropped copy's times where it has none. They go on
// _copyT, not into meta, so matching and first-seen keys don't change. The first
// copy with a start wins; an end only fills in when the kept listing has a start
// or the same copy gave it one.
function copyTimes_(keep,dup){
  var k=rawTimes_(keep),d=rawTimes_(dup),c=keep._copyT||{};
  var hasStart=!!(k.t||c.t);
  if(!hasStart&&d.t){c.t=d.t;c.t_show=d.t_show;hasStart=true;}
  if(hasStart&&!k.te&&!c.te&&d.te)c.te=d.te;
  if(c.t||c.te)keep._copyT=c;
}

// ── The ticket seller's start wins (v2.88) ──
// A listing whose time comes from where the tickets are sold. 19hz rows can carry
// a ticket link, but their time is 19hz's own. SeatGeek is resale.
function isTicketListing_(ev){
  if(ev.title!==undefined||ev._listOrigin||ev._source==='community')return false;
  return ev._source==='yoshis'||isVenueSiteUrl_(ev.lk)||(isTicketUrl(ev.lk)&&!/seatgeek|bandsintown/i.test(ev.lk));
}
function noteTicketTime_(keep,dup){
  if(!isTicketListing_(dup))return;
  var t=rawTimes_(dup).t;
  if(t)(keep._tix=keep._tix||[]).push(t);
}

// The List show that ev (a ticket listing) is for when their times are too far
// apart for dedupeFind: same venue, night and act, one listing on The List and one from this seller (two
// would be an early and a late show), at most 4 h apart.
function ticketFarTwin_(rlNorm,ev,all){
  if(!isTicketListing_(ev))return null;
  var vk=dedupeInfo(ev).vk,at=dedupeStartMins(ev);
  if(at===null)return null;
  var hits=(rlNorm[ev.date+'|'+vk]||[]).filter(function(l){return dedupeSameActs(l,ev);});
  if(hits.length!==1||!dedupeTimesClose(hits[0],ev,240))return null;
  var other=(all||[]).some(function(o){
    return o!==ev&&o.date===ev.date&&o._source===ev._source&&isTicketListing_(o)&&dedupeStartMins(o)!==at&&dedupeSameActs(o,ev);
  });
  return other?null:hits[0];
}

// Sets _tixT where no seller agrees with the kept doors or show time. With several
// sellers' times, the closest one to the kept start.
var LAST_TIME_DIFFS_=[];
function ticketTimeWins_(keep,diffs){
  if(!keep._tix||(!keep._listOrigin&&keep.title===undefined))return;
  var k=rawTimes_(keep);
  if(!k.t)return;   // copyTimes_ already filled it in
  var doors=rlTimeToMins(k.t),show=k.t_show?rlTimeToMins(k.t_show):doors;
  if(keep._tix.some(function(t){var m=rlTimeToMins(t);return Math.abs(m-doors)<5||Math.abs(m-show)<5;}))return;
  keep._tixT=keep._tix.slice().sort(function(a,b){return Math.abs(rlTimeToMins(a)-show)-Math.abs(rlTimeToMins(b)-show);})[0];
  var name=keep._parsed?(keep._parsed.artists||[])[0]:(keep.bands||[])[0];
  diffs.push(keep.date+' '+(name||'')+': '+k.t+(k.t_show?'/'+k.t_show:'')+' -> '+keep._tixT);
}

// Meta key an event's first-seen stamp lives under (null: community add).
function eventMetaKey_(ev){if(ev._source==='community'||ev._communityId)return null;return ev._parsed?metaKey('hz',ev):metaKey('rl',ev);}

// The kept show keeps the earlier first-seen stamp of the two, so merging copies
// can't flag a show NEW (or put it in the digest) again. Shows without a stamp
// (pre-v2.34) are left alone: they are never NEW.
function dedupeCarryFirstSeen_(meta,keep,dup){
  var kk=eventMetaKey_(keep),dk=dup._parsed?metaKey('hz',dup):metaKey('rl',dup);
  var km=kk&&meta.events[kk],dm=meta.events[dk];
  if(km&&km.fs&&dm&&dm.fs&&dm.fs<km.fs)km.fs=dm.fs;
}

// v2.36: ids are frozen in the meta entry the first time they're assigned, so a
// show keeps its id when another show at the same venue and date appears or goes
// away (the "--<act>" tiebreaker used to come and go with it). Events sharing a
// meta key in one build are not frozen. extra: dropped copies that still count
// toward the tiebreaker; they get an _id but nothing is stored for them.
function assignEventIds(events,extra,meta){
  var all=events.concat(extra||[]),counts={};
  all.forEach(function(ev){var source=ev._parsed?'19hz':'riotlist',venue=ev._parsed?ev._parsed.venue:(ev.venue||'');var base=source+'-'+ev.date+'-'+venueSlug(venue);counts[base]=(counts[base]||0)+1;ev._idBase=base;ev._idSource=source;});
  all.forEach(function(ev){var needsTB=counts[ev._idBase]>1,fb='';if(needsTB){if(ev._parsed)fb=(ev._parsed.artists&&ev._parsed.artists[0])||'';else fb=(ev.bands&&ev.bands[0])||'';}ev._id=eventId(ev._idSource,ev.date,ev._parsed?ev._parsed.venue:(ev.venue||''),fb,needsTB);delete ev._idBase;delete ev._idSource;});
  if(!meta||!meta.events)return;
  var keyCount={},used={};
  events.forEach(function(ev){var k=eventMetaKey_(ev);if(k)keyCount[k]=(keyCount[k]||0)+1;});
  var free=[];
  events.forEach(function(ev){
    var k=eventMetaKey_(ev),m=k&&keyCount[k]===1?meta.events[k]:null;
    if(m&&m.id&&!used[m.id]){ev._id=m.id;used[m.id]=true;}else free.push([ev,m]);
  });
  free.forEach(function(p){var ev=p[0],m=p[1];used[ev._id]=true;if(m&&!m.id)m.id=ev._id;});
}

function eventId(source, date, venue, firstBand, needsTiebreaker) {
  var base = source + '-' + date + '-' + venueSlug(venue);
  return needsTiebreaker ? base + '--' + artistSlug(firstBand || 'unknown') : base;
}

function metaKey(source,ev){if(source==='rl'){const fb=(ev.bands&&ev.bands[0])?ev.bands[0]:'';return'rl|'+ev.date+'|'+venueSlug(ev.venue)+'|'+slug(fb).substring(0,20);}return'hz|'+ev.date+'|'+slug(ev.title).substring(0,40);}
// v2.34: fs = first-seen build time (ISO; absent for pre-v2.34 entries or when
// fsStamp is null), ls = last build date that saw the entry (pruning key).
function updateMeta(meta,key,ev,today,fsStamp){const fp=JSON.stringify(ev).substring(0,200);const m=meta.events[key];if(!m){meta.events[key]={da:today,dm:today,fp:fp,ls:today};if(fsStamp)meta.events[key].fs=fsStamp;return;}m.ls=today;if(m.fp!==fp){m.dm=today;m.fp=fp;}}

// ─── buildEventLinks ─────────────────────────────────────────────────────────
// NEW: Routes a raw URL to the correct structured slot based on source and
// URL content. Returns an object with only the non-empty slots populated.
//
// Slot priority (highest → lowest for the flat `lk` fallback):
//   ticket  — first-party box office (TM, EB, Eventim, 19hz ticket heuristic,
//              community)
//   resale  — secondary/resale market (SeatGeek)
//   venue   — venue's own event page (Yoshi's, Paramount and VenueSites.js scrapes)
//   promoter— promoter page or non-ticket 19hz link
var TICKET_DOMAINS=[
  'ticketmaster','axs.com','eventbrite','seatgeek','dice.fm','tixr.com',
  'eventim','ticketweb','showclix','holdmyticket','universe.com',
  'tickets.com','ticketfly','bandsintown','etix.com','ovationtix.com','venuepilot',
];
function isTicketUrl(url){
  if(!url)return false;
  var u=url.toLowerCase();
  for(var i=0;i<TICKET_DOMAINS.length;i++){if(u.indexOf(TICKET_DOMAINS[i])!==-1)return true;}
  return false;
}
 
function buildEventLinks(source,rawUrl){
  var links={};
  if(!rawUrl)return links;
  var url=rawUrl.trim();
  if(!url)return links;
 
  if(source==='yoshis'||source==='paramount'||isVenueSiteUrl_(url)){
    links.venue=url;
  } else if(source==='sg'){
    links.resale=url;
  } else if(source==='tm'||source==='eb'||source==='eventim'){
    links.ticket=url;
  } else if(source==='19hz'){
    // 19hz links are ambiguous — route by URL content.
    // Known ticket domains → ticket; anything else (Facebook event,
    // promoter site, venue page) → promoter.
    if(isTicketUrl(url))links.ticket=url;
    else links.promoter=url;
  } else {
    // community, riotlist (future), any merged hz lk on an rl record.
    // Prefer ticket slot; if URL looks non-ticket treat as promoter.
    if(isTicketUrl(url)||source==='community')links.ticket=url;
    else links.promoter=url;
  }
  return links;
}

function inferEventType(rawTitle, artists, venue, ev) {
  var tl = (rawTitle || '').toLowerCase();
  var vl = (venue || '').toLowerCase();
  if (/\blate\s+night\s+clubbing\b/i.test(tl)) return 'dj';
  if (ev._isSports) return 'sports';

  // Comedy venue → always comedy
  for (var i = 0; i < COMEDY_VENUES.length; i++) {
    if (vl.indexOf(COMEDY_VENUES[i]) !== -1) return 'comedy';
  }
  // Comedy keywords in title
  // Note: "improv" alone is excluded — too many jazz false positives
  if (/\bcomedy\b|\bcomedian\b|\bstand.?up\b|\bimprov comedy\b|\bcomic\b/.test(tl)) return 'comedy';

  // Film venue → always film
  for (var i = 0; i < FILM_VENUES.length; i++) {
    if (vl.indexOf(FILM_VENUES[i]) !== -1) return 'film';
  }
  if (/\bfilm\b|\bscreening\b|\bdocumentary\b/.test(tl)) return 'film';

  if (/happy\s+hour/.test(tl)) return 'happy_hour';

  if (/karaoke/.test(tl)) {
    var firstArtist = ((artists || [])[0] || '').toLowerCase();
    if (!artists || artists.length <= 1 || /karaoke/.test(firstArtist)) return 'karaoke';
  }

  // Non-show events → 'other'
  var fullTitle = ((rawTitle + ' ' + (artists || []).join(' ')).toLowerCase());
  if (/\brecord\s+swap\b/i.test(fullTitle))                     return 'other';
  if (/\bmembership\s+meeting\b/i.test(fullTitle))               return 'other';
  if (/\bmeet\s*[&and]+\s*greet\b/i.test(fullTitle))            return 'other';
  if (/\bvip\s+(?:experience|package|lounge)\b/i.test(fullTitle)) return 'other';
  if (/\bpre[\s-]show\s+vip\b/i.test(fullTitle))                return 'other';
  if (/\bphoto\s+opportunity\b.*ticket\s+not\s+included/i.test(fullTitle)) return 'other';

  // Dance night / dance party → dj
  if (/\bdance\s+(night|party)\b/i.test(tl)) return 'dj';
  if (/\ball\s+vinyl\b/i.test(tl)) return 'dj';
  // v2.58: ticket-seller category + per-act title screen (EventTypes.js).
  var screened = screenEventType_(artists, venue, ev);
  if (screened) return screened;
  return ev._ebIsDJ ? 'dj' : 'live';
}

var ARTIST_NOISE_STRIP = [
  // leading "special guest(s)" prefix
  /^special\s+guests?\s*/i,
  // trailing "record release" variants
  /\s*\brecord\s+release\b.*$/i,
  /\s*\balbum\s+release\b.*$/i,
  /\s*\bep\s+release\b.*$/i,
  /\s*\bsingle\s+release\b.*$/i,
];

// Also: entire-entry filters — drop the entry entirely if it's only noise
var ARTIST_DROP_ENTRIES = [
  /^record\s+release.*$/i,
  /^album\s+release.*$/i,
  /^special\s+guests?$/i,
  /^and\s+more$/i,
  /^more$/i,
  /^tba$/i,
  /^tbd$/i,
];

function cleanArtistName(a) {
  for (var i = 0; i < ARTIST_DROP_ENTRIES.length; i++) {
    if (ARTIST_DROP_ENTRIES[i].test(a.trim())) return null;  // signal: drop entirely
  }
  var s = a;
  ARTIST_NOISE_STRIP.forEach(function(re) { s = s.replace(re, '').trim(); });
  return s || null;
}

// ── Venue-specific artist name cleaning ──────────────────────────────────────
function cleanArtistNamesForVenue(artists, venue, priceRef) {
  var vl = (venue || '').toLowerCase();
  var isSmiley = vl.indexOf("smiley") !== -1;
  var isFaight = vl.indexOf("faight") !== -1;
  var isYBG = vl.indexOf('yerba buena') !== -1;
  return artists.map(function(a) {
    var s = a;

    if (isSmiley) {
      // Capture FREE before stripping (use to set price)
      if (/\bFREE\b/.test(s) && priceRef && !priceRef.value) {
        priceRef.value = 'free';
      }
      // Strip INSIDE / OUTSIDE / FREE suffixes (with leading dash/space)
      s = s.replace(/\s*[-–]\s*(?:INSIDE|OUTSIDE|FREE)\b/gi, '').trim();
    }

    if (isFaight) {
      // Strip "Live @ The Faight" in various punctuation forms
      s = s.replace(/\s*[-–|]\s*Live\s*@\s*The\s*Faight\b.*$/i, '').trim();
    }

    if (isYBG) {
      s = s.replace(/\s+at\s+ybg\s*festival\b.*$/i, '').trim();
    }
    
    return s;
  }).filter(function(a) { return a.length > 0; });
}

// Returns { artists: string[], firstActTime: string|null }
// Strips parentheticals from all artist names.
// If the first artist has a time paren AND ev.t is empty, returns that time
// as firstActTime so classifyEvent() can promote it to t.
// Time parens on non-first artists are dropped (used as slot info, not event start).
// Special case: if paren content looks like a disambiguation (e.g. city abbrev "N.C.",
// "two shows", "solo", "accordion") rather than a time, it's simply dropped.
var TIME_PAREN_RE = /\((\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)?)\)/i;
var DROP_PAREN_RE = /\([^)]{1,60}\)/g;  // drop all parens

function stripArtistParens(artists) {
  var firstActTime = null;
  var out = artists.map(function(a, idx) {
    var m = TIME_PAREN_RE.exec(a);
    if (m && idx === 0) firstActTime = normalizeEventTime(m[1]);
    return a.replace(DROP_PAREN_RE, '').trim();
  }).filter(function(a) { return a.length > 0; });
  return { artists: out, firstActTime: firstActTime };
}

// Normalizes "5pm", "4.45pm", "noon", "12pm" → "5pm", "4:45pm", "12pm"
function normalizeEventTime(t) {
  if (!t) return '';
  t = t.toLowerCase().trim().replace('.', ':');
  if (t === 'noon') return '12pm';
  // "5" with no meridiem — assume pm for evening, am for midnight-ish
  if (/^\d{1,2}(:\d{2})?$/.test(t)) {
    var h = parseInt(t);
    return t + (h >= 8 ? 'pm' : 'am');
  }
  return t;
}

// ─── Classification ───────────────────────────────────────────────────────────
// CHANGED:
//   - lk: all sources now pass ev.lk through (no longer blanked for rl/venue
//     sources).
//   - rawTags: picks up _hzTags when present (merged from 19hz onto rl record).
//   - pr: picks up _hzPromoter when present (merged from 19hz onto rl record).
//   - links: new structured field from buildEventLinks().
//   - flat lk: retained for PWA backward compat; set to highest-priority link
//     (ticket > resale > venue > promoter).
function classifyEvent(ev,meta,mbCache,venueRegistry,overrides,taxonomy){
const isHz=!!ev._parsed,isCommunity=ev._source==='community';
const parsed=isHz?ev._parsed:null,date=ev.date,srcVenue=isHz?parsed.venue:(ev.venue||'');
const srcCity = isHz ? parsed.city
         : (isCommunity ? '' 
            : (ev._city || extractCity(ev.maps_url || '', ev.venue || '')));
// v2.85: "Hopmonk" in Sebastopol and in Novato are two venues. Ids and meta keys
// below stay on the source's name.
const inTown=venueInTown_(srcVenue,srcCity),venue=inTown?inTown.name:srcVenue,city=inTown?inTown.city:srcCity;
const price=isHz?parseHzPrice(ev.area||ev.venue||''):(isCommunity?(ev.meta?ev.meta.match(/Price:\s*([^.]+)/)?.[1]||'':''):parseRlPrice(ev.meta||''));
const age=isHz?parseHzAge(ev.area||ev.venue||''):(isCommunity?(ev.meta?ev.meta.match(/(\d+\+|all ages)/i)?.[1]||'':''):parseRlAge(ev.meta||''));
const rlTimes=(isHz||isCommunity)?null:parseRlTimes(ev.meta||'');
var time=isHz?(ev.time_start||''):(isCommunity?(ev.t||ev.tStart||''):rlTimes.t);
var t_show=(isHz||isCommunity)?(isCommunity?(ev.tStart||''):''):rlTimes.t_show;
var timeEnd=isHz?(ev.time_end||''):(isCommunity?(ev.tEnd||''):rlTimes.te);
const copyT=ev._copyT||{};   // v2.88: from a copy of this show (copyTimes_)
if(!time&&copyT.t){time=copyT.t;t_show=copyT.t_show||'';}
if(!timeEnd&&copyT.te)timeEnd=copyT.te;
if(ev._tixT){   // v2.88: the ticket seller's start wins (ticketTimeWins_); earlier doors stay
  const tixM=rlTimeToMins(ev._tixT),endM=rlTimeToMins(timeEnd);
  if(t_show&&rlTimeToMins(time)<tixM)t_show=ev._tixT;else{time=ev._tixT;t_show='';}
  if(endM!==null&&(endM-tixM+1440)%1440>720)timeEnd='';   // now ends before it starts
}
var priceRef = { value: price };
var artists = cleanArtistNamesForVenue(
  isHz ? parsed.artists : (ev.bands || []),
  venue,
  priceRef
);
var parenResult = stripArtistParens(artists);
artists = parenResult.artists.map(cleanArtistName).filter(Boolean);
if (!artists.length) artists = [''];
if (!time && parenResult.firstActTime) {
  time = parenResult.firstActTime;
}
var finalPrice = priceRef.value || price;
  // All sources now pass lk through. For merged rl+hz records, ev.lk was
  // populated by mergeEvents() from the 19hz record.
  const rawLk=ev.lk||'';
  const ln=isHz?(ev.lk_label||''):'';
 
  // Promoter string: 19hz direct events use promoter/area; riotlist records
  // that matched a 19hz entry get the merged _hzPromoter.
  const pr=isHz?(ev.promoter||ev.area||''):(ev._hzPromoter||'');
 
  // Subgenre tags: 19hz direct events use parsed.genres; riotlist records that
  // matched a 19hz entry get the merged _hzTags.
  const rawTags=isHz?(parsed.genres||[]):(ev._hzTags||[]);
  if(isCommunity&&ev._communityGenre)rawTags.push(ev._communityGenre);
  const seenTags={};
  const dedupedTags=rawTags.filter(function(t){const k=t.toLowerCase().trim();if(!k||seenTags[k])return false;seenTags[k]=true;return true;});
 
  const source=isHz?'19hz':(ev._source||ev._listOrigin||'riotlist');
  const id=ev._communityId||ev._id||eventId(source,date,srcVenue,'',false);
  const mkey=isHz?metaKey('hz',ev):(isCommunity?('comm|'+date+'|'+venueSlug(srcVenue)):metaKey('rl',ev));
  const mentry=(meta&&meta.events&&meta.events[mkey])||{};
  if(ev._tmSg&&dedupedTags.indexOf(ev._tmSg)===-1)dedupedTags.push(ev._tmSg);
  if(ev._ebIsDJ&&!dedupedTags.length)dedupedTags.push('club');
  if(ev._sfjazzGenres&&ev._sfjazzGenres.length)ev._sfjazzGenres.forEach(function(g){if(dedupedTags.indexOf(g)===-1)dedupedTags.push(g);});
  if(ev._ebParenTags&&ev._ebParenTags.length)ev._ebParenTags.forEach(function(t){if(dedupedTags.indexOf(t)===-1)dedupedTags.push(t);});
  // v2.72: 19hz's "hardcore" is the rave kind; punk keeps the word.
  if(dedupedTags.some(isBareHardcore_)){
    var hcTx=taxonomy||SG2G;
    var hcTags=splitHardcoreTags_(dedupedTags,isHz||!!ev._hzTags,billGenresFromArtists_(artists,mbCache||{},overrides||{},hcTx,null),hcTx);
    dedupedTags.splice.apply(dedupedTags,[0,dedupedTags.length].concat(hcTags));
  }
  var gInfo={};
  var rawG=inferGenres(dedupedTags,venue,artists,mbCache||{},venueRegistry||{},overrides||{},taxonomy||SG2G,gInfo);
  var finalG=currentGenreNames_(rawG);
  // v2.54: subgenre from the act that gave the show its genre, not any act.
  var mbSubgenre=null;
  if(!dedupedTags.length&&artists.length&&mbCache){var sgTags=subgenreActTags_(artists,mbCache,overrides||{},taxonomy||SG2G,finalG);if(sgTags)mbSubgenre=mbDerivedSubgenre(sgTags,finalG);}
  var finalSg=dedupedTags.length?dedupedTags:(mbSubgenre?[mbSubgenre]:[]);
  // v2.63: subgenres set by hand in the app come first (owner beats every source).
  var ovSubs=overrideSubgenres_(artists,overrides||{},finalG);
  if(ovSubs.length){var ovSeen={};ovSubs.forEach(function(x){ovSeen[x.toLowerCase()]=true;});finalSg=ovSubs.concat((dedupedTags.length?dedupedTags:[]).filter(function(x){return!ovSeen[String(x).toLowerCase().trim()];}));}
 
  // Build structured links object. Source for merged rl+hz records is 'riotlist'
  // but the lk came from 19hz, so route it through the 19hz heuristic.
  var linkSource=source;
  if((source==='riotlist'||source==='foopee')&&ev._hzPromoter!==undefined&&rawLk)linkSource='19hz';
  var links=buildEventLinks(linkSource,rawLk);
 
  // Flat lk for PWA backward compat: highest-priority link wins.
  var flatLk=links.ticket||links.resale||links.venue||links.promoter||'';
 // Build rawTitle for type inference (before the return statement)
  var rawTitle = isHz ? (ev.title || '') : artists.join(' · ');
  var et = inferEventType(rawTitle, artists, venue, ev);
  // A ball game has no genre: an arena's default genre must not label it.
  if(et==='sports')finalG=rawG;

  var out={id:id,d:date,v:venue,c:city,r: (lookupVenueMeta(venue, venueRegistry).region) || cityToRegion(city),p:finalPrice,t:time,t_show:t_show,te:timeEnd,age:age,et:et,so:ticketRawSoldOut_(ev),pit:false,a:artists.length?artists:[''],g:finalG,s:source,sg:finalSg,lk:flatLk,ln:ln,pr:pr,links:Object.keys(links).length?links:undefined,n:[],da:mentry.da||null,dm:mentry.dm||null,fs:mentry.fs||undefined,aka:ev._aka&&ev._aka.length?ev._aka.slice():undefined,rec:!!ev._recurring,dj:!!(ev._ebIsDJ),community:isCommunity||false,_pending:isCommunity?(ev._pending||false):undefined,maps_url: ev.maps_url || '',...withSourceVenueLoc_(lookupVenueMeta(venue,venueRegistry),ev._venueLoc)};
  // v2.81: vg = the venue's default genre; gv = this show's genre is only that.
  var vDef=venueDefaultGenre_(venue,venueRegistry||{},overrides||{});
  if(vDef)out.vg=currentGenreNames_([vDef])[0];
  if(gInfo.fromVenue)out.gv=1;
  if(source==='19hz'&&et==='live'&&!out.dj&&liveActsOn19hz_(dedupedTags,artists,mbCache,overrides,taxonomy||SG2G))out.lv=1;
  return ev._communityType?setUserEventType_(out,ev._communityType):out;}

// ─── MB-derived subgenre ──────────────────────────────────────────────────────
var TAG_TO_SUBGENRE={'soul':'R&B/Soul','r&b':'R&B/Soul','rnb':'R&B/Soul','neo soul':'R&B/Soul','neo-soul':'R&B/Soul','contemporary r&b':'R&B/Soul','alternative r&b':'R&B/Soul','motown':'R&B/Soul','quiet storm':'R&B/Soul','smooth soul':'R&B/Soul','blue-eyed soul':'R&B/Soul','pop soul':'R&B/Soul','psychedelic soul':'R&B/Soul','northern soul':'R&B/Soul','southern soul':'R&B/Soul','deep soul':'R&B/Soul','memphis soul':'R&B/Soul','chicago soul':'R&B/Soul','new jack swing':'R&B/Soul','funk soul':'R&B/Soul','hip hop soul':'R&B/Soul','trap soul':'R&B/Soul','doo-wop':'R&B/Soul','r&b/soul':'R&B/Soul','soul music':'R&B/Soul','retro-soul':'R&B/Soul','electro-soul':'R&B/Soul','british soul':'R&B/Soul','jazz':'Jazz','bebop':'Jazz','fusion':'Jazz','smooth jazz':'Jazz','free jazz':'Jazz','latin jazz':'Jazz','acid jazz':'Jazz','hard bop':'Jazz','contemporary jazz':'Jazz','modal jazz':'Jazz','cool jazz':'Jazz','swing':'Jazz','big band':'Jazz','jazz fusion':'Jazz','gospel':'Gospel','blues':'Blues','electric blues':'Blues','chicago blues':'Blues','delta blues':'Blues','hip hop':'Hip-Hop','hip-hop':'Hip-Hop','rap':'Hip-Hop','boom bap':'Hip-Hop','alternative hip hop':'Hip-Hop','conscious hip hop':'Hip-Hop','east coast hip hop':'Hip-Hop','west coast hip hop':'Hip-Hop','southern hip hop':'Hip-Hop','underground hip hop':'Hip-Hop','reggae':'Reggae/Dancehall','dancehall':'Reggae/Dancehall','roots reggae':'Reggae/Dancehall','lovers rock':'Reggae/Dancehall','conscious reggae':'Reggae/Dancehall','dub':'Dub','ska':'Ska','punk':'Punk','hardcore':'Hardcore','post-punk':'Post-punk/Goth Rock','emo':'Post-Hardcore/Emo','post-hardcore':'Post-Hardcore/Emo','metal':'Prog/Power Metal','black metal':'Black/Death Metal','death metal':'Black/Death Metal','doom':'Doom/Sludge/Stoner','thrash':'Thrash','metalcore':'Metalcore/Deathcore','folk':'Folk','country':'Americana/Country','americana':'Americana/Country','bluegrass':'Bluegrass/Roots','singer-songwriter':'Singer-Songwriter','house':'House','techno':'Techno','trance':'Trance/Hard Dance','dubstep':'Bass','drum and bass':'Bass','disco':'Disco/Funk','funk':'Disco/Funk','synthpop':'Synthwave/EBM','new wave':'Synthwave/EBM','cumbia':'Cumbia','salsa':'Cumbia','reggaeton':'Reggaeton/Perreo'};

// v2.56: `tops` = the show's genre(s); a subgenre filed under another top is
// skipped. Map = Tag Mapping sheet over TAG_TO_SUBGENRE once the build loads it
// (MbGenres.js setActiveSubgenreMaps_); TAG_TO_SUBGENRE alone otherwise.
function mbDerivedSubgenre(tags,tops){if(!tags||!tags.length)return null;var map=SUBGENRE_ACTIVE_||TAG_TO_SUBGENRE;var topList=tops?(Array.isArray(tops)?tops:[tops]):[];var sorted=tags.slice().sort(function(a,b){return(tagCount(b)||0)-(tagCount(a)||0);});for(var i=0;i<sorted.length;i++){var t=tagName(sorted[i]);if(!t)continue;var sg=subgenreFromTag_(t,map);if(!sg)continue;var top=SUB_TO_TOP_ACTIVE_&&SUB_TO_TOP_ACTIVE_[sg];if(topList.length&&top&&topList.indexOf(top)===-1)continue;return sg;}return null;}  // v2.54: whole words only

// ─── Artist links map ─────────────────────────────────────────────────────────
// v2.50: overrides sheet links are merged in (column D was loaded but never used),
// and each artist carries its own genre as `g` for the artist page.
function buildArtistLinksMap(mbCache,events,overrides,taxonomy){
  var activeKeys={};
  (events||[]).forEach(function(ev){(ev.a||[]).forEach(function(a){if(a&&String(a).trim())activeKeys[artistCacheKey(a)]=a;});});
  var ovArtists=(overrides&&overrides.artists)||{},map={},withLinks=0,weakCount=0;
  var headliners={};
  (events||[]).forEach(function(ev){var h=(ev.a||[]).filter(function(a){return a&&String(a).trim();})[0];if(h)headliners[artistCacheKey(h)]=true;});
  Object.keys(activeKeys).forEach(function(key){
    var entry=mbCache[key]||{};
    var ov=ovArtists[key];
    // v2.57: unconfirmed lookup matches stay off the page unless a person set links.
    // v2.63: a genre set by hand doesn't confirm the match (links only).
    var weak=!overrideHasLinks_(ov)&&weakLookupLinks_(entry);
    var links=weak?{}:refileArtistLinks_(mergeArtistLinks_(entry.links&&typeof entry.links==='object'?entry.links:{},ov));
    var hasLinks=Object.keys(links).length>0;
    if(weak){weakCount++;var mw=mbIdFromUrl_(entry.links.musicbrainz);if(mw)links.mw=mw;}
    // v2.95: the lookup's only same-name artist, refused as weak.
    else if(entry.mw&&!mbIdFromEntry_(entry)&&!entry.pin&&!overrideHasLinks_(ov)&&!(ov&&ov.clearLinks))links.mw=entry.mw;
    var g=artistOwnGenre_(activeKeys[key],mbCache,overrides,taxonomy||SG2G);
    // v2.94: not looked up yet, or an old miss still to be retried.
    if(!links.musicbrainz&&!links.mw&&!(ov&&ov.clearLinks)&&(!mbCache[key]||mbStaleMiss_(entry,activeKeys[key]))&&!looksLikeEventTitle_(activeKeys[key]))links.np=1;
    if(!hasLinks&&!g&&!links.mw&&!links.np)return;
    if(hasLinks)withLinks++;
    if(g)links.g=g;
    if(ov&&ov.genre&&ov.genre===g&&ov.subs&&ov.subs.length)links.gs=ov.subs.slice();
    // v2.80: otherwise the act's own subgenres. Without `gs` the app shows its
    // first show's, which are the headliner's; an act that only opens and has
    // none gets [] (genre chip only).
    else if(g&&!(ov&&ov.genre)){
      var own=artistOwnSubgenres_(ov&&ov.tags&&ov.tags.length?ov.tags.map(function(t){return{name:t,count:1};}):entry.tags,g);
      if(own.length||!headliners[key])links.gs=own;
    }
    map[key]=links;
  });
  Logger.log('buildArtistLinksMap: '+withLinks+' artists with links, '+weakCount+' unconfirmed matches held back, '+Object.keys(map).length+' entries');
  return map;
}

// ─── Four-tier genre inference ────────────────────────────────────────────────
// v2.50 order: artist overrides > source tags > the acts' own genres (headliner
// first, see billGenresFromArtists_) > name keywords > overrides Venues tab >
// venue registry genre. Tags match whole words (tagToBucket_), no substrings.
// Name keywords moved below the lookup: "DJ " -> House beat DJ Shadow's tags.
// v2.81: a venue's own genre (overrides Venues tab, then the registry), or null.
function venueDefaultGenre_(venue,venueRegistry,overrides){
  if(overrides&&overrides.venues){var vl=(venue||'').toLowerCase().trim();var vov=overrides.venues[vl];if(!vov){var ovKeys=Object.keys(overrides.venues);for(var oi=0;oi<ovKeys.length;oi++){if(vl.indexOf(ovKeys[oi])!==-1){vov=overrides.venues[ovKeys[oi]];break;}}}if(vov&&vov.genre)return vov.genre;}
  if(venue&&venueRegistry&&typeof venueRegistryMatch_==='function'){var vh=venueRegistryMatch_(venue,venueRegistry);if(vh&&vh.entry&&vh.entry.genre)return vh.entry.genre;}
  return null;
}

// `info` (optional): info.fromVenue is set when only the venue gave the genre.
function inferGenres(tags,venue,artists,mbCache,venueRegistry,overrides,taxonomy,info){
  const buckets={};var tx=taxonomy||SG2G;
  if(overrides&&overrides.artists&&artists&&artists.length){artists.forEach(function(artist){if(!artist)return;var ov=overrides.artists[artistCacheKey(artist)];if(!ov)return;if(ov.genre){buckets[ov.genre]=true;return;}if(ov.tags&&ov.tags.length){var g=tagsToGenreWithTaxonomy(ov.tags.map(function(t){return{name:t,count:1};}),tx);if(g)buckets[g]=true;}});}
  if(Object.keys(buckets).length)return Object.keys(buckets);
  (tags||[]).forEach(function(tag){var b=tagToBucket_(tag,tx);if(b)buckets[b]=true;});
  if(Object.keys(buckets).length)return Object.keys(buckets);
  var venueG=null;if(venue&&venueRegistry&&typeof venueRegistryMatch_==='function'){var vh0=venueRegistryMatch_(venue,venueRegistry);venueG=(vh0&&vh0.entry&&vh0.entry.genre)||null;}
  var bill=billGenresFromArtists_(artists,mbCache||{},overrides,tx,venueG);
  if(bill.length)return bill;
  // v2.59: a DJ on a band bill ("Swingin' Utters; ...; dj Nate") says nothing
  // about the bill's genre; its "dj " name keyword made foopee punk bills House.
  // DJ acts count here only when every act is a DJ.
  var allDjActs=billIsAllDjs_(artists);
  if(artists&&artists.length){artists.forEach(function(artist){if(!artist)return;if(!allDjActs&&isDjActName_(artist))return;const kg=classifyByArtistName(artist);if(kg)buckets[kg]=true;});}
  if(Object.keys(buckets).length)return Object.keys(buckets);
  var def=venueDefaultGenre_(venue,venueRegistry,overrides);
  if(!def)return[];
  if(info)info.fromVenue=true;
  return[def];
}

function splitGenreTags(titleStr){const m=titleStr.match(/\)([^)]+)$/);if(!m)return[];return m[1].split(',').map(function(s){return s.trim();}).filter(Boolean);}

// ─── MusicBrainz cache + lookup ───────────────────────────────────────────────
var DIACRITIC_MAP={'ø':'o','Ø':'o','å':'a','Å':'a','æ':'ae','Æ':'ae','ð':'d','Ð':'d','þ':'th','Þ':'th','ß':'ss','ł':'l','Ł':'l','œ':'oe','Œ':'oe','ı':'i'};
function artistCacheKey(name){if(!name)return'';var s=String(name).toLowerCase().trim();var mapped='';for(var i=0;i<s.length;i++){var ch=s[i];mapped+=(DIACRITIC_MAP.hasOwnProperty(ch)?DIACRITIC_MAP[ch]:ch);}if(mapped.normalize)mapped=mapped.normalize('NFD').replace(/[̀-ͯ]/g,'');return mapped;}

const MB_SEARCH_BASE='https://musicbrainz.org/ws/2/artist/?fmt=json&limit=8&query=artist:';  // v2.50: 8 (was 3) so same-name artists can be compared
const MB_LOOKUP_BASE='https://musicbrainz.org/ws/2/artist/';
const MB_MAX_NEW_PER_RUN=12;
const MB_RETRY_DAYS=30;
const MB_REFRESH_DAYS=90;
const MB_MIN_SCORE=85;
const MB_MAX_TAGS=10;
const MB_BACKFILL_CUTOFF=330;
const MB_FUZZY_MIN_SCORE=90;
const MB_PRUNE_TTL_DAYS=180;
const MB_MAX_URL_LEN=300;
const LASTFM_API_KEY=SCRIPT_SECRETS_.LASTFM_API_KEY||'';
const LASTFM_BASE='https://ws.audioscrobbler.com/2.0/?format=json&method=artist.getinfo';
const LASTFM_MAX_TAGS=8;
const MB_LINK_TYPES={'official homepage':'homepage','bandcamp':'bandcamp','lyrics':'lyrics','discography':'discography','allmusic':'allmusic','last.fm':'lastfm','setlist.fm':'setlistfm','soundcloud':'soundcloud','discogs':'discogs'};

function mbLinkKeyFromUrl(url){if(!url)return null;if(/open\.spotify\.com/i.test(url))return'spotify';if(/music\.apple\.com/i.test(url))return'apple_music';if(/bandcamp\.com/i.test(url))return'bandcamp';if(/instagram\.com/i.test(url))return'instagram';if(/facebook\.com/i.test(url))return'facebook';if(/twitter\.com|x\.com/i.test(url))return'twitter';if(/music\.youtube\.com/i.test(url))return'youtube_music';if(/youtube\.com/i.test(url))return'youtube';if(/soundcloud\.com/i.test(url))return'soundcloud';if(/\/\/(?!store\.)[^\/]*tidal\.com/i.test(url))return'tidal';if(/qobuz\.com/i.test(url))return'qobuz';if(/pandora\.com/i.test(url))return'pandora';if(/iheart\.com/i.test(url))return'iheart';if(/audiomack\.com/i.test(url))return'audiomack';if(/mixcloud\.com/i.test(url))return'mixcloud';if(/deezer\.com/i.test(url))return'deezer';if(/music\.amazon/i.test(url))return'amazon_music';if(/discogs\.com/i.test(url))return'discogs';return null;}

function loadMbCache(){const text=readJsonFile(MB_CACHE_DOC_NAME);if(!text)return{};try{const raw=JSON.parse(text);const out={};Object.keys(raw).forEach(function(k){const v=raw[k];if(!v)return;if(Array.isArray(v.tags)){if(v.tags.length&&typeof v.tags[0]==='string')v.tags=v.tags.map(function(t){return{name:t,count:1};});out[k]=v;}else if(typeof v==='object'&&v.g!==undefined){var tags=v.g&&v.g!=='other'?[{name:v.g.toLowerCase(),count:1}]:[];out[k]={tags:tags,links:{},ts:v.ts||'2000-01-01',score:tags.length?85:null,manual:v.manual||false};}else if(typeof v==='string'){var tags=v&&v!=='other'?[{name:v.toLowerCase(),count:1}]:[];out[k]={tags:tags,links:{},ts:'2000-01-01',score:tags.length?85:null,manual:false};}});return dropBareRoleEntries_(out);}catch(e){Logger.log('MB cache parse error: '+e);return{};}}

function saveMbCache(cache){writeJsonFile(MB_CACHE_DOC_NAME,JSON.stringify(cache));}
function mbNeedsLookup(entry,retryDate,refreshDate){if(!entry)return true;if(entry.manual||entry.pin)return false;if(!entry.tags||!entry.tags.length)return!entry.ts||entry.ts<=retryDate;return entry.ts&&entry.ts<=refreshDate;}

function enrichWithMusicBrainz(appEvents,mbCache){var lookups=0;const today=formatLocalDate(new Date());const retryDate=offsetDate(-MB_RETRY_DAYS),refreshDate=offsetDate(-MB_REFRESH_DAYS);appEvents.forEach(function(ev){if(lookups>=MB_MAX_NEW_PER_RUN)return;(ev.a||[]).forEach(function(artist){if(!artist||!artist.trim()||lookups>=MB_MAX_NEW_PER_RUN)return;const key=artistCacheKey(artist),entry=mbCache[key];if(!mbNeedsLookup(entry,retryDate,refreshDate)){if(entry&&entry.tags&&entry.tags.length&&ev.g&&ev.g[0]==='Indie/Alt'){var g=tagsToGenreWithTaxonomy(entry.tags,SG2G);if(g)ev.g=[g];}return;}const result=mbLookupCompat_(artist);lookups++;mbCache[key]=result?{tags:result.tags,links:result.links||{},ts:today,score:result.score||null,manual:false,_src:result._src||undefined}:{tags:[],links:{},ts:today,score:null,manual:false};if(result&&result.tags.length&&ev.g&&ev.g[0]==='Indie/Alt'){var g=tagsToGenre(result.tags);if(g)ev.g=[g];}});});Logger.log('MB nightly: '+lookups+' lookups, cache: '+Object.keys(mbCache).length);}

function enrichCommunityArtists(appEvents,mbCache){var lookups=0,MAX=20,today=formatLocalDate(new Date());var retryDate=offsetDate(-MB_RETRY_DAYS),refreshDate=offsetDate(-MB_REFRESH_DAYS);appEvents.forEach(function(ev){if(!ev.community)return;if(lookups>=MAX)return;(ev.a||[]).forEach(function(artist){if(!artist||!artist.trim()||lookups>=MAX)return;var key=artistCacheKey(artist),entry=mbCache[key];if(!mbNeedsLookup(entry,retryDate,refreshDate))return;var result=mbLookupCompat_(artist);lookups++;mbCache[key]=result?{tags:result.tags,links:result.links||{},ts:today,score:result.score||null,manual:false,_src:result._src||undefined}:{tags:[],links:{},ts:today,score:null,manual:false};Logger.log('enrichCommunityArtists: "'+artist+'" — '+(result?(result.tags.length+' tags, '+Object.keys(result.links||{}).length+' links'):'no result'));});});Logger.log('enrichCommunityArtists: '+lookups+' lookups');}

function enrichEbArtists(appEvents,mbCache){var ebSources={};EB_ORGANIZERS.forEach(function(o){ebSources[o.source]=true;});var lookups=0,MAX=30,today=formatLocalDate(new Date());var retryDate=offsetDate(-MB_RETRY_DAYS),refreshDate=offsetDate(-MB_REFRESH_DAYS);appEvents.forEach(function(ev){if(!ebSources[ev.s])return;if(lookups>=MAX)return;(ev.a||[]).forEach(function(artist){if(!artist||!artist.trim()||lookups>=MAX)return;var key=artistCacheKey(artist),entry=mbCache[key];if(!mbNeedsLookup(entry,retryDate,refreshDate))return;var result=mbLookupCompat_(artist);lookups++;mbCache[key]=result?{tags:result.tags,links:result.links||{},ts:today,score:result.score||null,manual:false,_src:result._src||undefined}:{tags:[],links:{},ts:today,score:null,manual:false};});});Logger.log('enrichEbArtists: '+lookups+' lookups');}

// ─── backfillMusicBrainz (v2.22) ─────────────────────────────────────────────
// v2.51: {cacheKey: name} for every act on an upcoming show in the built feed.
function backfillArtistsFromFeed_() {
  try {
    var text = readJsonFile(OUTPUT_DOC_NAME);
    if (!text) return null;
    var feed = JSON.parse(text), today = formatLocalDate(new Date()), out = {}, n = 0;
    (feed.events || []).forEach(function(ev) {
      if (!ev || (ev.d && ev.d < today)) return;
      (ev.a || []).forEach(function(a) { if (a && String(a).trim()) { out[artistCacheKey(a)] = String(a).trim(); n++; } });
    });
    if (!n) return null;
    Logger.log('backfillMusicBrainz: artists from feed built ' + ((feed._meta || {}).built_at || '?'));
    return out;
  } catch (e) {
    Logger.log('backfillMusicBrainz: feed unreadable (' + e + '); fetching sources');
    return null;
  }
}

function backfillArtistsFromSources_(mbCache) {
  const rlRaw   = fetchListRaw();
  const hzHtml  = fetchUrl(HZ_URL);
  const hzParsed = hzHtml ? parse19hz(hzHtml) : { oneOff: [], recurring: [] };
  const hzAll   = hzParsed.oneOff.concat(hzParsed.recurring);
  const tmRaw   = TM_API_KEY ? fetchTicketmaster() : [];
  const sgRaw   = SG_API_KEY ? fetchSeatgeek()     : [];
  const ebRaw   = EB_API_KEY ? fetchEventbrite()   : [];
  const etRaw   = fetchEventim();
  ebApplyDjFlags(ebRaw, mbCache);
  const allArtists = {};
  function addArtists(bands) {
    (bands || []).forEach(function(a) { if (a && a.trim()) allArtists[artistCacheKey(a)] = a; });
  }
  rlRaw.forEach(function(ev)  { addArtists(ev.bands); });
  hzAll.forEach(function(ev)  { var p = ev._parsed || parse19hzTitle(ev.title || ''); addArtists(p.artists); });
  tmRaw.forEach(function(ev)  { addArtists(ev.bands); });
  sgRaw.forEach(function(ev)  { addArtists(ev.bands); });
  ebRaw.forEach(function(ev)  { addArtists(ev.bands); });
  etRaw.forEach(function(ev)  { addArtists(ev.bands); });
  fetchDice().forEach(function(ev) { addArtists(ev.bands); });
  return allArtists;
}

// Collects artists from ALL sources. Runs every 4 hours via setupBackfillTrigger().
// v2.62: triggered runs record their run time (Schedule.js runtime budget).
function backfillMusicBrainz(e) {
  var t0 = Date.now();
  try { return backfillMusicBrainzRun_(); }
  finally { if (isTriggeredRun_(e)) recordTriggerRuntime_('backfill', Date.now() - t0); }
}

function backfillMusicBrainzRun_() {
  Logger.log('backfillMusicBrainz v2.56: starting');
  mbBusyState_.streak = 0;
  mbSearchCache_ = {};
  const startMs = Date.now(), cutoffMs = MB_BACKFILL_CUTOFF * 1000;
  const today = formatLocalDate(new Date());
  const retryDate = offsetDate(-MB_RETRY_DAYS), refreshDate = offsetDate(-MB_REFRESH_DAYS);
  var mbCache = loadMbCache();

  // v2.51: artists come from the last built feed (the names the app shows and
  // keys links by), not a fresh fetch of every source: that took ~70 s of the
  // 330 s budget. New artists get looked up on the first run after a build.
  // Falls back to fetching the sources if the feed can't be read.
  const allArtists = backfillArtistsFromFeed_() || backfillArtistsFromSources_(mbCache);

  // v2.64: MusicBrainz links and "wrong artist" set in the app's Fix links pin
  // the cache entry first (mbPinFromAppFixes_), so nothing below re-matches it.
  try {
    var pin = mbPinFromAppFixes_(mbCache, readOwnerJson_(ARTIST_FIXES_FILE), today);
    if (pin.pinned || pin.cleared || pin.unpinned || pin.pending)
      Logger.log('backfillMusicBrainz: app MB fixes: ' + pin.pinned + ' pinned, ' + pin.cleared + ' cleared, ' + pin.unpinned + ' unpinned, ' + pin.pending + ' pending');
  } catch (pe) { Logger.log('backfillMusicBrainz: app MB fixes failed: ' + pe); }

  Logger.log('backfillMusicBrainz: ' + mbReuseMatches_(mbCache, Object.keys(allArtists)) + ' matches reused from another spelling');

  // v2.67: similar artists for the app's suggestions, first because the lookups
  // below usually use up the run. At most SIMILAR_RUN_MS of it (Similar.js).
  similarRefresh_(allArtists, mbCache, today);

  // Work in priority order under one time budget:
  //   1. lookups due (new artists, empty entries after 30 days, refresh after 90)
  //   2. relink: MB matched but the url-rels fetch failed (503), so no links
  //   3. recheck (v2.51: batched name check, see below) of entries from before
  //      v2.50, whose match had no name check, then links for kept ones
  //   4. Spotify search for artists still without a Spotify link (optional)
  // Event titles ("X w/ Y", "presents:") are not looked up.
  const isTitle = {};
  Object.keys(allArtists).forEach(function(k) { if (looksLikeEventTitle_(allArtists[k])) isTitle[k] = true; });
  const todo = Object.keys(allArtists).filter(function(k) {
    return !isTitle[k] && (mbNeedsLookup(mbCache[k], retryDate, refreshDate) || lastfmRecheck_(mbCache[k]) || mbStaleMiss_(mbCache[k], allArtists[k]) || mbNameSuspect_(mbCache[k], allArtists[k]));
  });
  // v2.94: new artists first; old misses only use the time that is left. (v2.104:
  // misses due only for their leader's name, a few dozen, go with the new ones.)
  todo.sort(function(a, b) { return (mbStaleMiss_(mbCache[a]) ? 1 : 0) - (mbStaleMiss_(mbCache[b]) ? 1 : 0); });
  const relink = Object.keys(allArtists).filter(function(k) {
    return !isTitle[k] && todo.indexOf(k) === -1 && mbNeedsRelink_(mbCache[k]);
  });
  const recheck = Object.keys(allArtists).filter(function(k) {
    var e = mbCache[k];
    // conf 'tie' = picked by the v2.50 tie-break (California/US first), which
    // swapped "kuru" for a Sacramento band: those get a fresh v2.51 lookup.
    return !isTitle[k] && e && !e.manual && !e.pin && (!(e.v >= ARTIST_LOOKUP_VERSION) || e.conf === 'tie') && todo.indexOf(k) === -1 && relink.indexOf(k) === -1;
  });
  Logger.log('backfillMusicBrainz: ' + Object.keys(allArtists).length + ' total artists (' +
             Object.keys(isTitle).length + ' event titles skipped), ' + todo.length + ' need lookup, ' +
             relink.length + ' need links, ' + recheck.length + ' to recheck');

  // With a Spotify key, MusicBrainz stops 60 s early so Spotify always gets a
  // slice (the v2.50 recheck backlog would otherwise use every run for days).
  const spotifyOn = !!spotifyCreds_();
  const mbCutoffMs = spotifyOn ? cutoffMs - 60000 : cutoffMs;
  mbBusyState_.noRetryAfter = startMs + mbCutoffMs;
  function timeUp() { return Date.now() - startMs > mbCutoffMs; }
  function spotifyTimeUp() { return Date.now() - startMs > cutoffMs; }
  var done = 0, resolved = 0, lfmHits = 0, transient = 0, relinked = 0, rechecked = 0, replaced = 0, spFound = 0, spTried = 0;
  // v2.52: the batched name check runs first. It costs ~1 MB call per 40
  // entries, and relinks (~5 s each) used to take every run before it got a turn.
  // v2.51 recheck: entries with an MB id are name-checked in batches of 40
  // (mbNamesByIds_); only a name mismatch costs a full lookup. Entries without
  // an id (misses, Last.fm-only) are just marked: their normal 30/90-day
  // retry covers them.
  var redo = [];
  var withId = recheck.filter(function(k) {
    if (mbCache[k].conf === 'tie') { redo.push({ k: k, why: 'v2.50 tie-break pick' }); return false; }
    if (mbIdFromEntry_(mbCache[k])) return true;
    mbCache[k].v = ARTIST_LOOKUP_VERSION; rechecked++; return false;
  });
  for (var bi = 0; bi < withId.length && !timeUp() && !mbTooBusy_(); bi += MB_RECHECK_BATCH) {
    var batch = withId.slice(bi, bi + MB_RECHECK_BATCH);
    var nb = mbNamesByIds_(batch.map(function(k) { return mbIdFromEntry_(mbCache[k]); }));
    if (!nb.ok) { transient++; continue; }
    batch.forEach(function(k) {
      var e = mbCache[k], id = mbIdFromEntry_(e), names = nb.names[id], qk = artistMatchKey_(allArtists[k]);
      if (!names || !names.some(function(n) { return artistMatchKey_(n) === qk; })) {
        redo.push({ k: k, why: 'different name' });
      } else if (mbShortAliasOnly_(nb.artists[id], allArtists[k])) {
        redo.push({ k: k, why: 'short alias' });
      } else if (e.conf && e.conf !== 'spotify' && mbWeakMatch_(nb.artists[id], allArtists[k])) {
        // Picked by v2.50-v2.52 (they set conf) with nothing tying it to the show.
        redo.push({ k: k, why: 'weak match' });
      } else {
        e.v = ARTIST_LOOKUP_VERSION; e.mbid = id; e.mbName = names[0];
        if (mbHasOnlyMbLinks_(e)) e.rp = 1;  // links fetch hit a 503 before v2.50
        rechecked++;
      }
    });
  }
  // v2.95: up to 15 suggestions from earlier runs first (a backlog of lookups can
  // take every run's time), the rest after the lookups.
  var confirmed = 0, confirmTried = 0;
  var maybes = [mbConfirmMaybes_(mbCache, Object.keys(allArtists), today, timeUp, 15)];
  var primed = {};
  for (var i = 0; i < todo.length && !timeUp() && !mbTooBusy_(); i++) {
    var key = todo[i];
    if (!primed[key] && mbBatchable_(allArtists[key])) {
      var group = [];
      for (var g = i; g < todo.length && group.length < MB_SEARCH_BATCH; g++) {
        if (primed[todo[g]] || !mbBatchable_(allArtists[todo[g]])) continue;
        primed[todo[g]] = true; group.push(allArtists[todo[g]]);
      }
      if (group.length > 1) mbPrimeSearches_(group);
    }
    var result = mbLookup(allArtists[key]);
    if (result && (result.transient || result.skip)) { if (result.transient) transient++; continue; }
    var prevEntry = mbCache[key], prevSp = prevEntry && prevEntry.spAt;
    if (mbStillConfirmed_(prevEntry, result)) { prevEntry.ts = today; done++; continue; }
    mbCache[key] = mbCacheEntryFromResult_(result, today);
    if (prevSp && !(prevEntry.links && prevEntry.links.spotify)) mbCache[key].spAt = prevSp;
    mbKeepNameSearchLinks_(prevEntry, mbCache[key]);
    if (result && result.tags && result.tags.length) { resolved++; if (result._src === 'lastfm') lfmHits++; }
    done++;
    if (done % 20 === 0) Logger.log('backfillMusicBrainz: ' + done + '/' + todo.length + ' (' + resolved + ' resolved, ' + lfmHits + ' via Last.fm)');
  }
  maybes.push(mbConfirmMaybes_(mbCache, Object.keys(allArtists), today, timeUp));
  maybes.forEach(function(x) { confirmed += x.confirmed; confirmTried += x.checked; transient += x.transient; });
  for (var m = 0; m < redo.length && !timeUp() && !mbTooBusy_(); m++) {
    var ck = redo[m].k, why = redo[m].why, old = mbCache[ck], oldId = mbIdFromEntry_(old), name = allArtists[ck];
    var nr = mbLookup(name);
    if (nr && (nr.transient || nr.skip)) { if (nr.transient) transient++; continue; }
    Logger.log('recheck: "' + name + '" was MB ' + oldId + (old.mbName ? ' "' + old.mbName + '"' : '') +
               ' (' + why + '); now ' + (nr && nr.mbName ? '"' + nr.mbName + '" ' + nr.mbid : 'no match'));
    var keepSp = old.spAt;
    mbCache[ck] = mbCacheEntryFromResult_(nr, today);
    if (keepSp && !(old.links && old.links.spotify)) mbCache[ck].spAt = keepSp;
    replaced++; rechecked++;
  }
  for (var j = 0; j < relink.length && !timeUp() && !mbTooBusy_(); j++) {
    var rk = relink[j], re = mbCache[rk], lr = mbFetchLinks_(mbIdFromEntry_(re));
    if (!lr) { transient++; continue; }
    var merged = {};
    Object.keys(re.links || {}).forEach(function(k) { merged[k] = re.links[k]; });
    Object.keys(lr.links).forEach(function(k) { if (!merged[k]) merged[k] = lr.links[k]; });
    re.links = merged; delete re.rp; re.relinkedAt = today;
    if (!re.mbid) re.mbid = mbIdFromEntry_(re);
    relinked++;
  }
  // Relinks flagged by the recheck above run in this same pass while time lasts.
  for (var r2 = 0; r2 < recheck.length && !timeUp() && !mbTooBusy_(); r2++) {
    var rk2 = recheck[r2], re2 = mbCache[rk2];
    if (!mbNeedsRelink_(re2)) continue;
    var lr2 = mbFetchLinks_(mbIdFromEntry_(re2));
    if (!lr2) { transient++; continue; }
    Object.keys(lr2.links).forEach(function(k) { if (!re2.links[k]) re2.links[k] = lr2.links[k]; });
    delete re2.rp; re2.relinkedAt = today; relinked++;
  }
  // v2.56: artists tagged from the app since their tags were last read go first.
  var appTagged = 0;
  if (!timeUp() && !mbTooBusy_()) {
    var appDue = mbAppTaggedDue_(mbCache, Object.keys(allArtists), mbRecentlyTagged_());
    if (appDue.length) appTagged = mbRefreshAppTagged_(mbCache, appDue, today);
  }
  // v2.55: weekly tag refresh for matched artists without tags (batched).
  var tagFresh = 0, tagCalls = 0, tagSince = offsetDate(-MB_TAG_REFRESH_DAYS);
  var tagDue = Object.keys(allArtists).filter(function(k) { return !isTitle[k] && mbNeedsTagRefresh_(mbCache[k], tagSince); });
  for (var ti = 0; ti < tagDue.length && tagCalls < MB_TAG_REFRESH_MAX_CALLS && !timeUp() && !mbTooBusy_(); ti += MB_RECHECK_BATCH) {
    var tb = tagDue.slice(ti, ti + MB_RECHECK_BATCH);
    var tr = mbNamesByIds_(tb.map(function(k) { return mbIdFromEntry_(mbCache[k]); }));
    tagCalls++;
    if (!tr.ok) { transient++; continue; }
    tb.forEach(function(k) {
      var e = mbCache[k], a = tr.artists[mbIdFromEntry_(e)];
      e.tagAt = today;
      var tags = mbTagsFromArtist_(a);
      if (tags.length) { e.tags = tags; e.ts = today; tagFresh++; Logger.log('tags: "' + allArtists[k] + '" now tagged on MB (' + tags.slice(0, 3).map(function(t) { return t.name; }).join(', ') + ')'); }
    });
  }
  if (spotifyOn) {
    Object.keys(allArtists).forEach(function(k) {
      if (isTitle[k] || spotifyTimeUp() || spotifyState_.stopped) return;
      var e = mbCache[k];
      if (!e) return;  // looked up first; Spotify on the next run
      if (spotifyEnrichEntry_(e, allArtists[k], today)) { spTried++; if (e.links && e.links.spotify) spFound++; }
    });
  }
  // v2.58: Apple Music via the iTunes Search API (no key), after Spotify.
  // v2.91: only with APPLE_LOOKUP_ON=1 (Apple refuses these servers).
  var amTried = 0, amFound = 0, amOn = PropertiesService.getScriptProperties().getProperty('APPLE_LOOKUP_ON') === '1';
  if (amOn) Object.keys(allArtists).forEach(function(k) {
    if (isTitle[k] || spotifyTimeUp() || appleState_.stopped) return;
    var e = mbCache[k];
    if (!e) return;
    if (appleEnrichEntry_(e, allArtists[k], today)) { amTried++; if (e.links && e.links.apple_music) amFound++; }
  });
  if (timeUp()) Logger.log('backfillMusicBrainz: time limit reached. The next run continues.');
  Logger.log('backfillMusicBrainz v2.60: ' + done + ' lookups (' + resolved + ' resolved, ' + lfmHits + ' via Last.fm), ' +
             relinked + ' relinked, ' + rechecked + ' rechecked (' + replaced + ' replaced), ' + appTagged + ' tagged in the app re-read, ' +
             tagFresh + ' newly tagged (' + tagDue.length + ' untagged due, ' + tagCalls + ' calls), ' + confirmed + '/' + confirmTried + ' unconfirmed matches confirmed by Spotify link, ' + transient + ' MB busy (retry next run), ' +
             (mbTooBusy_() ? 'MB stopped early (busy), ' : '') + 'Spotify ' + (spotifyOn ? spFound + '/' + spTried + ' found' + (spotifyState_.stopped ? ' (' + spotifyState_.stopReason + ')' : '') : 'off (no key)') +
             ', Apple Music ' + (amOn ? amFound + '/' + amTried + ' found' + (appleState_.stopped ? ' (' + appleState_.stopReason + ')' : '') : 'off'));

  mbCache = pruneMbCache(mbCache, allArtists);
  saveMbCache(mbCache);
  Logger.log('backfillMusicBrainz: done. Cache: ' + Object.keys(mbCache).length + ' entries.');
}

// Usage: run once after fixing a typo in riotlist/source data.
// Pass the old (wrong) and new (correct) artist name.
// Clears the stale cache entry and queues the correct key for immediate lookup.
function forceRebackfillByKey(wrongName, correctName) {
  var mbCache = loadMbCache();
  var oldKey = artistCacheKey(wrongName);
  var newKey = artistCacheKey(correctName);
  if (oldKey && mbCache[oldKey]) {
    delete mbCache[oldKey];
    Logger.log('forceRebackfillByKey: deleted stale key "' + oldKey + '"');
  }
  // Force lookup for the correct name
  var result = mbLookup(correctName);
  var today = formatLocalDate(new Date());
  if (result && (result.transient || result.skip)) {
    Logger.log('forceRebackfillByKey: ' + (result.skip ? 'looks like an event title, not looked up' : 'MusicBrainz busy, try again'));
  } else if (result && result.tags && result.tags.length) {
    mbCache[newKey] = mbCacheEntryFromResult_(result, today);
    Logger.log('forceRebackfillByKey: "' + correctName + '" → ' +
               result.tags.length + ' tags, ' +
               Object.keys(result.links || {}).length + ' links');
  } else {
    Logger.log('forceRebackfillByKey: no MB result for "' + correctName + '"');
  }
  saveMbCache(mbCache);
}
// Example call: forceRebackfillByKey('Dougle Poole', 'Dougie Poole');

// ─── setupBackfillTrigger (v2.22) ─────────────────────────────────────────────
// Run once manually to install a 4-hour backfill trigger.
function setupBackfillTrigger() {
  ScriptApp.getProjectTriggers().forEach(function(t) {
    var fn = t.getHandlerFunction();
    if (fn === 'backfillMusicBrainz' || fn === BACKFILL_TRIGGER_FN || fn === 'runBackfillStep') {
      ScriptApp.deleteTrigger(t);
    }
  });
  ScriptApp.newTrigger('backfillMusicBrainz').timeBased().everyHours(4).create();
  Logger.log('setupBackfillTrigger: installed backfillMusicBrainz() every 4 hours');
}

// ─── clearRecurringStore (v2.22) ──────────────────────────────────────────────
// Run once after deploying to clear old-format store entries.
function clearRecurringStore() {
  writeJsonFile(RECURRING_DOC_NAME, JSON.stringify({ events: {} }));
  Logger.log('clearRecurringStore: done. Run buildBayShows() to repopulate.');
}

function forceRebackfillNulls(){Logger.log('forceRebackfillNulls: resetting ts on null/empty cache entries...');var mbCache=loadMbCache(),reset=0;Object.keys(mbCache).forEach(function(k){var entry=mbCache[k];if(!entry||entry.manual)return;var hasContent=(entry.tags&&entry.tags.length>0)||(entry.links&&Object.keys(entry.links).length>0);if(!hasContent){entry.ts='2000-01-01';reset++;}});saveMbCache(mbCache);Logger.log('forceRebackfillNulls: backdated '+reset+' entries. Run backfillMusicBrainz().');}

function forceRebackfillFuzzyMismatches(){Logger.log('forceRebackfillFuzzyMismatches: scanning...');var mbCache=loadMbCache(),reset=0;var noisePatterns=[/\sb2b\s/i,/^of\s+the\s+/i,/\bafterparty\b/i,/\bday\s+party\b/i,/\bblock\s+party\b/i,/\bboat\s+party\b/i,/\brooftop\s+party\b/i,/\b&\s*friends\b/i,/\+\s*more\b/i,/\bpresents\b/i,/\bthursdays?\b/i,/\bsundays?\b/i,/\bsaturdays?\b/i,/\bwednesdays?\b/i,/\bfridays?\b/i,/late\s+night\s+clubbing/i,/industry\s+night/i,/dance\s+party/i,/dance\s+ritual/i,/happy\s+hour/i,/taco\s+tuesday/i,/drum\s+.?\s*bass/i];Object.keys(mbCache).forEach(function(k){var entry=mbCache[k];if(!entry||entry.manual||!entry.score)return;if(noisePatterns.some(function(re){return re.test(k);})){entry.ts='2000-01-01';reset++;}});saveMbCache(mbCache);Logger.log('forceRebackfillFuzzyMismatches: backdated '+reset+' entries.');}

var MAX_BACKFILL_TRIGGER_RUNS=30,BACKFILL_TRIGGER_FN='runBackfillStep',BACKFILL_RUN_COUNT_KEY='backfillTriggerRunCount';
function startBackfillTrigger(){stopBackfillTrigger();ScriptApp.newTrigger(BACKFILL_TRIGGER_FN).timeBased().everyHours(1).create();PropertiesService.getScriptProperties().setProperty(BACKFILL_RUN_COUNT_KEY,'0');Logger.log('startBackfillTrigger: hourly trigger installed.');}
function stopBackfillTrigger(){var removed=0;ScriptApp.getProjectTriggers().forEach(function(t){if(t.getHandlerFunction()===BACKFILL_TRIGGER_FN){ScriptApp.deleteTrigger(t);removed++;}});if(removed>0)Logger.log('stopBackfillTrigger: removed '+removed+' trigger(s).');PropertiesService.getScriptProperties().deleteProperty(BACKFILL_RUN_COUNT_KEY);}
function runBackfillStep(){var props=PropertiesService.getScriptProperties();var runCount=parseInt(props.getProperty(BACKFILL_RUN_COUNT_KEY)||'0',10)+1;props.setProperty(BACKFILL_RUN_COUNT_KEY,String(runCount));Logger.log('runBackfillStep: run '+runCount+' of max '+MAX_BACKFILL_TRIGGER_RUNS);if(runCount>=MAX_BACKFILL_TRIGGER_RUNS){Logger.log('runBackfillStep: reached safety cap.');stopBackfillTrigger();return;}backfillMusicBrainz();}

function lastfmLookup(artist){if(!LASTFM_API_KEY)return null;try{Utilities.sleep(300);var url=LASTFM_BASE+'&api_key='+encodeURIComponent(LASTFM_API_KEY)+'&artist='+encodeURIComponent(artist)+'&autocorrect=1';var resp=UrlFetchApp.fetch(url,{muteHttpExceptions:true});if(resp.getResponseCode()!==200)return null;var data=JSON.parse(resp.getContentText());if(!data||!data.artist||data.error)return null;var lfmArtist=data.artist;if(artistMatchKey_(lfmArtist.name||'')!==artistMatchKey_(artist)){Logger.log('Last.fm autocorrect rejected: "'+artist+'" -> "'+lfmArtist.name+'"');return null;}var rawTags=[];try{var tagList=lfmArtist.tags&&lfmArtist.tags.tag?lfmArtist.tags.tag:[];if(!Array.isArray(tagList))tagList=[tagList];rawTags=tagList.slice(0,LASTFM_MAX_TAGS).map(function(t,i){return{name:String(t.name||'').toLowerCase().trim(),count:LASTFM_MAX_TAGS-i};}).filter(function(t){return t.name&&t.name.length>0;});}catch(e){}if(!rawTags.length)return null;var links={};if(lfmArtist.url)links['lastfm']=lfmArtist.url;var lfmMbid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(lfmArtist.mbid||''))?String(lfmArtist.mbid).toLowerCase():null;return{tags:rawTags,links:links,mbid:lfmMbid};}catch(e){Logger.log('Last.fm lookup failed for "'+artist+'": '+e);return null;}}

function pruneMbCache(cache,activeArtistNames){var active=activeArtistNames||{},ttlThreshold=offsetDate(-MB_PRUNE_TTL_DAYS);var before=Object.keys(cache).length,pruned={},removedStale=0,removedEmpty=0;Object.keys(cache).forEach(function(key){if(active[key]||(cache[key]&&cache[key].manual)){pruned[key]=cache[key];return;}var entry=cache[key];if(!entry)return;var ts=entry.ts||'2000-01-01',hasContent=(entry.tags&&entry.tags.length>0)||(entry.links&&Object.keys(entry.links).length>0);if(ts<=ttlThreshold){removedStale++;return;}if(!hasContent&&ts<=offsetDate(-MB_RETRY_DAYS)){removedEmpty++;return;}pruned[key]=entry;});Logger.log('pruneMbCache: '+before+' → '+Object.keys(pruned).length+' entries. Removed '+removedStale+' stale + '+removedEmpty+' empty.');return pruned;}

var MB_FUZZY_BLOCKLIST={'various artists':true,'unknown artist':true,'traditional':true,'anonymous':true,'various':true,'[no artist]':true,'[unknown]':true,'no artist':true,'release':true,'b2b':true,'+':true,'| rg |':true,'disko disko':true,'supertramp':true,'lana del rey':true,'grateful dead':true,'the beatles':true,'j. k. rowling':true,'barbie':true,'ashanti':true,'dion':true,'drake':true};
var MB_STOP_WORDS={'of':true,'the':true,'at':true,'and':true,'a':true,'in':true,'de':true,'el':true,'la':true,'los':true,'las':true,'an':true,'or':true,'to':true,'ft':true,'feat':true,'vs':true,'mc':true,'no':true,'not':true,'were':true,'was':true,'by':true,'my':true,'its':true,'we':true,'are':true,'is':true,'dj':true,'presents':true,'pres':true};

function mbEditDistance1(a,b){if(Math.abs(a.length-b.length)>1)return false;if(a===b)return true;if(a.length===b.length){var diffPos=[];for(var i=0;i<a.length;i++){if(a[i]!==b[i])diffPos.push(i);}if(diffPos.length===1)return true;if(diffPos.length===2){var i1=diffPos[0],i2=diffPos[1];return i2===i1+1&&a[i1]===b[i2]&&a[i2]===b[i1];}return false;}var longer=a.length>b.length?a:b,shorter=a.length>b.length?b:a;for(var skip=0;skip<longer.length;skip++){if(longer.slice(0,skip)+longer.slice(skip+1)===shorter)return true;}return false;}

function mbNameSimilarity(queryName,resultName){function tokens(s){var words=s.toLowerCase().replace(/[^a-z0-9 ]/g,' ').split(/\s+/);var out={};words.forEach(function(w){if(w.length>=2&&!MB_STOP_WORDS[w])out[w]=true;});return out;}var qt=tokens(queryName),rt=tokens(resultName),qKeys=Object.keys(qt),rKeys=Object.keys(rt);if(!qKeys.length||!rKeys.length)return 0;var matched={},shared=0;qKeys.forEach(function(qk){if(rt[qk]){if(!matched[qk]){shared++;matched[qk]=true;}}else{for(var ri=0;ri<rKeys.length;ri++){if(!matched[rKeys[ri]]&&mbEditDistance1(qk,rKeys[ri])){shared++;matched[rKeys[ri]]=true;break;}}}});var union=Object.keys(Object.assign({},qt,rt)).length,sim=shared/union;var rawQueryWords=queryName.toLowerCase().replace(/[^a-z0-9 ]/g,' ').split(/\s+/).filter(function(w){return w.length>=2&&!MB_STOP_WORDS[w];});if(rKeys.length===1&&rawQueryWords.length>=2)return 0;return sim;}

function normalizeArtistForLookup(artist){if(!artist)return null;var name=artist.trim();name=name.replace(/\s*\([^)]*\)/g,'').trim();if(!name||name.length<2)return null;var testUrl=MB_SEARCH_BASE+encodeURIComponent('"'+name+'"');if(testUrl.length>MB_MAX_URL_LEN){Logger.log('normalizeArtistForLookup: name too long, skipping: "'+name.substring(0,60)+'..."');return null;}return name;}

function preNormalizeArtistForFuzzy(artist){if(!artist)return null;var s=artist.trim();var b2bParts=s.split(/\s+(?:b2b|b\s+2\s+b|vs\.?|versus)\s+/i);if(b2bParts.length>1)s=b2bParts[0].trim();s=s.replace(/^(?:host|w\/|of\s+the|&|\+)\s+/i,'').trim();var trailingNoise=[/\s*&\s*friends\s*$/i,/\s*\+\s*(?:more|friends)\s*$/i,/\s*\((?:live|tribute|comedian|a\/v\s+tour|vinyl\s+release|[^)]{0,30})\)\s*$/i,/\s+afterparty\s*$/i,/\s+day\s+party\s*$/i,/\s+block\s+party\s*$/i,/\s+boat\s+party\s*$/i,/\s+rooftop\s+party\s*$/i,/\s+presents\s*$/i,/\s+pres\.\s*$/i,/\s+tour\s*$/i];var prev;do{prev=s;trailingNoise.forEach(function(re){s=s.replace(re,'').trim();});}while(s!==prev);s=s.replace(/\s*\([^)]*\)\s*$/,'').trim();if(!s||s.length<2)return null;var djStripped=s.replace(/^dj\s+/i,'').trim();if(djStripped&&djStripped!==s&&!/\s/.test(djStripped))s=djStripped;return{query:s,simName:s};}

// v2.50: exact-name match (mbPickCandidate_), retries on MB 503, strict fuzzy
// path, Last.fm only on a same-name hit. Returns null (no match), {skip:true}
// (event title), {transient:true} (MB never answered; don't cache),
// {maybe: id} (unconfirmed), or {tags, links, score, mbid, mbName, conf, rp, _src}.
function mbLookup(artist){
  try{
    if(looksLikeEventTitle_(artist))return{skip:true};
    var queryName=normalizeArtistForLookup(artist);if(!queryName)return null;
    var stripped=queryName.replace(/^the\s+/i,'');
    var sr=mbSearchCandidates_(mbPhraseQuery_(queryName));if(!sr.ok&&sr.transient)return{transient:true};
    var pick=mbPickCandidate_(queryName,sr.candidates,MB_MIN_SCORE);
    if(!pick&&stripped!==queryName){var sr2=mbSearchCandidates_(mbPhraseQuery_(stripped));if(!sr2.ok&&sr2.transient)return{transient:true};pick=mbPickCandidate_(stripped,sr2.candidates,MB_MIN_SCORE);}
    var a=pick&&pick.artist,conf=pick?pick.conf:null,djMaybe=null;
    if(a&&MB_FUZZY_BLOCKLIST[(a.name||'').toLowerCase().trim()]){Logger.log('MB blocked: "'+artist+'" -> "'+a.name+'"');a=null;}
    if(!a){
      // Fuzzy: strip "& friends", "(live)", "DJ " etc., then still require the same name.
      var preNorm=preNormalizeArtistForFuzzy(queryName);
      if(preNorm&&artistMatchKey_(preNorm.query)!==artistMatchKey_(queryName)){
        var fr=mbSearchCandidates_(mbPhraseQuery_(preNorm.query));
        if(!fr.ok&&fr.transient)return{transient:true};
        var fp=mbPickCandidate_(preNorm.query,fr.candidates,MB_FUZZY_MIN_SCORE);
        if(fp&&/^dj\s/i.test(queryName)&&!/^dj\s/i.test(preNorm.query)){djMaybe=fp.artist.id;fp=null;}   // v2.101
        if(fp&&!MB_FUZZY_BLOCKLIST[(fp.artist.name||'').toLowerCase().trim()]){a=fp.artist;conf='fuzzy';Logger.log('MB fuzzy: "'+artist+'" -> "'+a.name+'"');}
      }
    }
    var lfmResult=null;
    // v2.69 (Darin chose "Refine it"): a Last.fm match counts only when Last.fm
    // ties it to a MusicBrainz artist (its mbid). About half the old Last.fm-only
    // genres were strangers' tags (Philadelphia Flyers -> Electronic). With an
    // mbid the entry becomes that MB artist (lastfmViaMb_); without one, nothing.
    if(!a){lfmResult=LASTFM_API_KEY?lastfmLookup(queryName):null;if(lfmResult&&lfmResult.mbid)return lastfmViaMb_(lfmResult);
      var mb=mbMaybeCandidate_(queryName,sr.candidates,MB_MIN_SCORE);if(mb||djMaybe)return{tags:[],links:{},maybe:mb?mb.id:djMaybe};
      // v2.104: still nothing, so the leader's own name ("X Trio" -> X).
      var ld=mbLeaderLookup_(queryName);if(!ld)return null;if(ld.transient)return{transient:true};
      if(!ld.artist)return{tags:[],links:{},maybe:ld.maybe};
      a=ld.artist;conf='leader';}
    var score=a.score||0;
    var tags=(a.tags||[]).sort(function(x,y){return(y.count||0)-(x.count||0);}).slice(0,MB_MAX_TAGS).map(function(t){return{name:t.name.toLowerCase(),count:t.count||0};});
    if(!tags.length&&(a.type==='Orchestra'||a.type==='Choir'))tags.push({name:'classical',count:1});
    // v2.69: Last.fm tags fill an untagged MB match only when Last.fm names the same MB artist.
    if(!tags.length&&LASTFM_API_KEY){lfmResult=lastfmLookup(queryName);if(!lfmResult||lfmResult.mbid!==a.id)lfmResult=null;else if(lfmResult.tags&&lfmResult.tags.length)tags=lfmResult.tags;}
    var links={},mbid=a.id,rp=false;
    if(mbid){var lr=mbFetchLinks_(mbid);if(lr)links=lr.links;else rp=true;}
    if(lfmResult&&lfmResult.links)Object.keys(lfmResult.links).forEach(function(k){if(!links[k])links[k]=lfmResult.links[k];});
    if(mbid&&!links['musicbrainz'])links['musicbrainz']='https://musicbrainz.org/artist/'+mbid;
    return{tags:tags,links:links,score:score,mbid:mbid||null,mbName:a.name||'',conf:conf,rp:rp};
  }catch(e){Logger.log('MB lookup failed for '+artist+': '+e);return{transient:true};}
}

// Old callers (pre-v2.22 enrich*, test helpers) expect null or {tags,...}.
function mbLookupCompat_(artist){var r=mbLookup(artist);return r&&(r.transient||r.skip)?null:r;}

// v2.50 cache entry from an mbLookup result (callers handle transient/skip).
function mbCacheEntryFromResult_(result,today){
  if(!result)return{tags:[],links:{},ts:today,score:null,manual:false,v:ARTIST_LOOKUP_VERSION,lfm2:1,mr:MB_MISS_RULES};
  var e={tags:result.tags||[],links:result.links||{},ts:today,score:result.score||null,manual:false,v:ARTIST_LOOKUP_VERSION};
  if(result._src)e._src=result._src;
  if(result.mbid)e.mbid=result.mbid;
  if(result.mbName)e.mbName=result.mbName;
  if(result.conf)e.conf=result.conf;
  if(result.rp)e.rp=1;
  if(result.maybe)e.mw=result.maybe;   // v2.95: unconfirmed
  e.mr=MB_MISS_RULES;
  e.lfm2=1;   // v2.69: looked up under the refined Last.fm rule
  return e;
}

// v2.50: returns {ok, candidates} (transient: MB never answered) instead of the
// first candidate over minScore; mbPickCandidate_ chooses by name.
function mbSearchCandidates_(queryStr){if(mbSearchCache_[queryStr])return{ok:true,candidates:mbSearchCache_[queryStr]};var r=mbFetchJson_(MB_SEARCH_BASE+encodeURIComponent(queryStr));if(!r.ok)return{ok:false,transient:!!r.transient,candidates:[]};return{ok:true,candidates:(r.data&&r.data.artists)||[]};}

function tagsToGenre(tags){return _tagsToGenreWithMap(tags,SG2G);}
function tagsToGenreWithTaxonomy(tags,tx){return _tagsToGenreWithMap(tags,tx||SG2G);}
// v2.50: per-tag bucket via tagToBucket_ (whole words, ArtistLookup.js).
function _tagsToGenreWithMap(tags,txMap){if(!tags||!tags.length)return null;if(!txMap)txMap=SG2G;var bucketVotes={},bucketBestTag={};var rave=raveHardcoreArtist_(tags);tags.forEach(function(tag){var t=tagName(tag);if(!t)return;if(rave&&isBareHardcore_(t))t=RAVE_HARDCORE_LABEL_;var weight=(tagCount(tag)||0)+1;var bucket=tagToBucket_(t,txMap);if(bucket){bucketVotes[bucket]=(bucketVotes[bucket]||0)+weight;bucketBestTag[bucket]=Math.max(bucketBestTag[bucket]||0,tagCount(tag)||0);}});if(!Object.keys(bucketVotes).length)return null;var winner=null,bestVotes=0,bestSingle=-1;Object.keys(bucketVotes).forEach(function(b){var v=bucketVotes[b],s=bucketBestTag[b]||0;if(v>bestVotes||(v===bestVotes&&s>bestSingle)){winner=b;bestVotes=v;bestSingle=s;}});return winner;}
function tagName(tag){if(!tag)return'';return(typeof tag==='object'?(tag.name||''):String(tag)).toLowerCase().trim();}
function tagCount(tag){if(!tag)return 0;return typeof tag==='object'?(tag.count||0):0;}
function offsetDate(days){const d=new Date();d.setDate(d.getDate()+days);return formatLocalDate(d);}
function retryThresholdDate(){return offsetDate(-MB_RETRY_DAYS);}

// ─── City / region / field parsers ───────────────────────────────────────────
// v2.29: an unknown non-empty city is Out of Area (was SF). No city at all still
// defaults to SF, since most city-less rows are SF venues.
function cityToRegion(city){const cl=(city||'').toLowerCase().trim();if(!cl)return'SF';for(var i=0;i<REGION_MAP.length;i++){const kws=REGION_MAP[i][0];for(var j=0;j<kws.length;j++){if(cl.indexOf(kws[j])!==-1)return REGION_MAP[i][1];}}return OUT_OF_AREA_REGION;}
function extractCity(mapsUrl, venueName) {
  try {
    const q = decodeURIComponent(
      (mapsUrl.match(/[?&]q=([^&]+)/) || [])[1] || ''
    ).replace(/\+/g, ' ');

    // Comma-separated: "Venue Name, City, State Zip" → second-to-last part
    const parts = q.split(',').map(s => s.trim()).filter(Boolean);
    if (parts.length >= 2) {
      // Last part is often "CA 94612" or just "CA" — second-to-last is city
      return parts[parts.length - 2].trim();
    }

    // No commas: "2025 Broadway Oakland CA 94612"
    // Strip trailing zip and state, take last remaining word(s)
    const noZip = q.replace(/\b\d{5}(-\d{4})?\b/, '').trim();
    const noState = noZip.replace(/\b[A-Z]{2}\b$/, '').trim();
    // City is typically the last word or two
    const words = noState.split(/\s+/).filter(Boolean);
    if (words.length >= 2) return words.slice(-2).join(' ');
    if (words.length === 1) return words[0];
  } catch (e) {}

  // Fallback: try venue name parenthetical like "Venue (City)"
  const m = venueName.match(/\(([^)]+)\)/);
  return m ? m[1] : '';
}
function parseRlPrice(meta){if(!meta)return'';const range=meta.match(/\$(\d[\d.,]*)(?:\s*[-–]\s*\$?(\d[\d.,]*))?(\+)?/i);if(range){var lo=range[1],hi=range[2],plus=range[3];if(hi)return'$'+lo+'-$'+hi;if(plus)return'$'+lo+'+';return'$'+lo;}if(/\bfree\b/i.test(meta))return'free';if(/donation/i.test(meta))return'donation';if(/benefit/i.test(meta))return'benefit';return'';}
function parseRlAge(meta){if(!meta)return'';if(/\ba\/a\b|all.ages/i.test(meta))return'all ages';const m=meta.match(/\b(\d+)\+/);return m?m[1]+'+':'';}

// v2.25: adds a 24h fallback. Several feeds riotlist now merges use "18:00",
// which the am/pm-only regexes never matched (→ blank time → PWA's ~8:30pm guess).
// v2.88: "noon"/"midnight" stand alone (the number before one is a price), "6.30pm"
// is 6:30pm, and only real clock hours count.
function parseRlTimes(meta){
  if(!meta)return{t:'',t_show:'',te:''};
  const TIME='\\b((?:1[0-2]|0?[1-9])(?::[0-5]\\d)?\\s*(?:am|pm))\\b';
  const clean=function(x){return x?x.toLowerCase().replace(/\s+/g,'').replace(/^0/,''):'';};
  var text=String(meta)
    .replace(/(^|[^$\d.:])12(?::00)?\s*(noon|midnight)\b/gi,'$1$2')
    .replace(/(^|[^$\d.])(\d{1,2})[.;]([0-5]\d)(?=\s*(?:am|pm)\b)/gi,'$1$2:$3')
    .replace(/\bnoon\b/gi,'12pm').replace(/\bmidnight\b/gi,'12am');
  var full=text.match(new RegExp(TIME+'\\s*/\\s*'+TIME+'(?:\\s+(?:til|until|to|-|–)\\s*'+TIME+')?','i'));
  if(full){
    var doors=clean(full[1]),show=clean(full[2]),gap=rlTimeToMins(doors)-rlTimeToMins(show);
    if(gap>0&&gap<=180){var x=doors;doors=show;show=x;}   // "7pm/6pm": written the wrong way round
    return{t:doors,t_show:show,te:clean(full[3])};
  }
  var til=text.match(new RegExp(TIME+'\\s+(?:til|until|to)\\s+'+TIME,'i'));
  if(til)return{t:clean(til[1]),t_show:'',te:clean(til[2])};
  var single=text.match(new RegExp(TIME,'i'));
  if(single)return{t:clean(single[1]),t_show:'',te:''};
  var t='',h24=text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b(?!\s*(?:am|pm))/i);
  if(h24){
    var hh=parseInt(h24[1],10),mm=h24[2],ap=hh>=12?'pm':'am',h12=hh%12||12;
    t=h12+(mm!=='00'?':'+mm:'')+ap;
  }
  return{t:t,t_show:'',te:''};
}
function parseRlTime(meta){return parseRlTimes(meta).t;}
function parseRlTimeEnd(meta){return parseRlTimes(meta).te;}
function parseHzPrice(v){if(!v)return'';if(/\bfree\b/i.test(v))return'free';const m=v.match(/\$[\d.,]+(?:-[\d.,]+)?(?:\+)?/);if(m)return m[0];if(/donation/i.test(v))return'donation';return'';}
function parseHzAge(v){if(!v)return'';if(/\ball ages\b|\ba\/a\b/i.test(v))return'all ages';const m=v.match(/\b(\d+)\+/);return m?m[1]+'+':'';}

// ─── 19hz title parser ────────────────────────────────────────────────────────
function parse19hzTitle(title){const at=title.lastIndexOf(' @ ');if(at<0)return{artists:[title],venue:'',city:'',genres:[]};const evPart=title.substring(0,at).trim(),vgPart=title.substring(at+3);const pm=vgPart.match(/\(([^)]+)\)/);const city=pm?pm[1]:'',venue=pm?vgPart.substring(0,pm.index).trim():vgPart.trim();const genres=pm?vgPart.substring(pm.index+pm[0].length).trim().split(',').map(function(s){return s.trim();}).filter(Boolean):[];let artists;const ci=evPart.indexOf(':');if(ci>=0){artists=evPart.substring(ci+1).trim().split(',').map(function(s){return s.trim();}).filter(Boolean);if(!artists.length)artists=[evPart];}else{artists=evPart.split(',').map(function(s){return s.trim();}).filter(Boolean);if(!artists.length)artists=[evPart];}return{artists:artists,venue:venue,city:city,genres:genres};}

var TM_GENRE_MAP={'R&B':{genre:'Hip-Hop/R&B',sg:'R&B/Soul'},'Soul':{genre:'Hip-Hop/R&B',sg:'R&B/Soul'},'Gospel':{genre:'Jazz/Soul',sg:'Gospel'},'Jazz':{genre:'Jazz/Soul',sg:'Jazz'},'Blues':{genre:'Jazz/Soul',sg:'Blues'},'Hip-Hop/Rap':{genre:'Hip-Hop/R&B',sg:'Hip-Hop'},'Hip-Hop':{genre:'Hip-Hop/R&B',sg:'Hip-Hop'},'Rap':{genre:'Hip-Hop/R&B',sg:'Hip-Hop'},'Reggae':{genre:'Reggae/Ska',sg:'Reggae/Dancehall'},'Pop':{genre:'Pop/EDM',sg:null},'Rock':{genre:'Rock',sg:null},'Alternative':{genre:'Indie/Alt',sg:null},'Indie':{genre:'Indie/Alt',sg:null},'Folk':{genre:'Indie/Alt',sg:'Folk'},'Country':{genre:'Indie/Alt',sg:'Americana/Country'},'Latin':{genre:'Latin',sg:null},'Electronic':{genre:'Electronic/Synth',sg:null},'Dance/Electronic':{genre:'Electronic/Synth',sg:null},'Classical':{genre:'Ambient/Classical',sg:null},'Metal':{genre:'Metal',sg:null},'Punk':{genre:'Punk/HC',sg:'Punk'}};

// Discovery API venueId must be a Discovery ID (e.g. "KovZpZAFkIlA"). The numeric
// IDs in TM_VENUES (229977 BAL, 229983 UC Theatre, 229877 Cobb's, 229947 Levi's)
// look like ticketmaster.com legacy page IDs and appear to return nothing.
function tmFindVenues() {
  ['Castro Theatre', 'UC Theatre', "Levi's Stadium", "Cobb's Comedy Club", 'BAL Theatre']
    .forEach(function(kw) {
      Utilities.sleep(300);
      var url = TM_API_BASE + '/venues.json?apikey=' + TM_API_KEY +
                '&keyword=' + encodeURIComponent(kw) + '&stateCode=CA&size=10';
      try {
        var resp = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
        var data = JSON.parse(resp.getContentText());
        var vs = (data._embedded && data._embedded.venues) || [];
        Logger.log('── ' + kw + ' (' + vs.length + ' hits)');
        vs.forEach(function(v) {
          Logger.log('   ' + v.id + '  |  ' + v.name + '  |  ' + ((v.city && v.city.name) || '') +
                     '  |  upcoming=' + ((v.upcomingEvents && v.upcomingEvents._total) || 0));
        });
      } catch (e) { Logger.log('tmFindVenues error "' + kw + '": ' + e); }
    });
}

// ─── Eventim API ──────────────────────────────────────────────────────────────
// City-based fetch (SF only — other cities not in Eventim's US geography).
// Venue-based fetch via search_term for out-of-SF venues (Stork Club, Mystic, etc.).
// Note: Eventim timestamps for some US venues carry wrong UTC offsets (e.g. -04:00
// instead of -07:00). eventimParseEvent() uses only the HH:MM digits and ignores
// the offset, so times render correctly regardless.
function fetchEventim() {
  var allEvents = [];

  // Pass 1: city_ids (SF)
  EVENTIM_CITIES.forEach(function(city) {
    var page = 1, totalPages = 1;
    while (page <= totalPages && page <= 10) {
      Utilities.sleep(300);
      var url = EVENTIM_API_BASE +
        '?webId=web__eventim-com&language=en&retail_partner=US1' +
        '&city_ids=' + encodeURIComponent(city.city_id) +
        '&sort=DateAsc&page=' + page;
      try {
        var resp = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
        var code = resp.getResponseCode();
        if (code !== 200) { Logger.log('fetchEventim city HTTP ' + code + ': ' + city.name); break; }
        var data = JSON.parse(resp.getContentText());
        totalPages = data.totalPages || 1;
        (data.productGroups || []).forEach(function(pg) {
          (pg.products || []).forEach(function(product) {
            var parsed = eventimParseEvent(product, pg);
            if (parsed) allEvents.push(parsed);
          });
        });
        Logger.log('fetchEventim city: ' + city.name + ' p' + page + '/' + totalPages +
                   ' — ' + (data.productGroups || []).length + ' groups');
        page++;
      } catch(e) { Logger.log('fetchEventim city error ' + city.name + ': ' + e); break; }
    }
  });

  // Pass 2: search_term venue queries
  var venueEvents = fetchEventimByVenue();
  allEvents = allEvents.concat(venueEvents);
  // v2.85: passes last, so a night's own link wins (same as fetchTicketmaster).
  allEvents = allEvents.filter(function(ev) { return !ev._package; })
    .concat(allEvents.filter(function(ev) { return ev._package; }));

  Logger.log('fetchEventim: ' + allEvents.length + ' total events (' + venueEvents.length + ' from venue queries)');
  return allEvents;
}

// Fetches events for specific out-of-SF venues via search_term.
// Validates each result against the expected venue_name to avoid false positives.
function fetchEventimByVenue() {
  var allEvents = [];
  var today = formatLocalDate(new Date());
  EVENTIM_VENUES.forEach(function(venueConfig) {
    var page = 1, totalPages = 1;
    while (page <= totalPages && page <= 10) {
      Utilities.sleep(300);
      var url = EVENTIM_API_BASE +
        '?webId=web__eventim-com&language=en&retail_partner=US1' +
        '&search_term=' + encodeURIComponent(venueConfig.search_term) +
        '&sort=DateAsc&page=' + page;
      try {
        var resp = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
        var code = resp.getResponseCode();
        if (code !== 200) {
          Logger.log('fetchEventimByVenue HTTP ' + code + ': ' + venueConfig.search_term);
          break;
        }
        var data = JSON.parse(resp.getContentText());
        totalPages = data.totalPages || 1;
        var count = 0;
        (data.productGroups || []).forEach(function(pg) {
          (pg.products || []).forEach(function(product) {
            // Validate venue name to avoid false positives from search_term matching
            var loc = (product.typeAttributes &&
                       product.typeAttributes.liveEntertainment &&
                       product.typeAttributes.liveEntertainment.location) || {};
            var resultVenue = (loc.name || '').toLowerCase();
            var expectedVenue = (venueConfig.match || venueConfig.venue_name).toLowerCase();
            if (!resultVenue) return;
            if (resultVenue.indexOf(expectedVenue) === -1 &&
                expectedVenue.indexOf(resultVenue) === -1) return;
            // Skip if date is past
            var startStr = (product.typeAttributes &&
                            product.typeAttributes.liveEntertainment &&
                            product.typeAttributes.liveEntertainment.startDate) || '';
            if (startStr && startStr.substring(0, 10) < today) return;
            var parsed = eventimParseEvent(product, pg, venueConfig);
            if (parsed) { allEvents.push(parsed); count++; }
          });
        });
        Logger.log('fetchEventimByVenue: ' + venueConfig.venue_name +
                   ' p' + page + '/' + totalPages + ' — ' + count + ' events');
        page++;
      } catch(e) {
        Logger.log('fetchEventimByVenue error ' + venueConfig.search_term + ': ' + e);
        break;
      }
    }
  });
  return allEvents;
}

// v2.85: "Steve Poltz - SOLD OUT!" -> "Steve Poltz"; "Willy Porter | Sunday
// Matinee Series" -> "Willy Porter"; "Mike Love Live at Felton Music Hall" ->
// "Mike Love". Only notes are dropped: any other "A | B" is left as it is.
var EVENTIM_NOTE_RE_ = /\b(?:series|seated|venue|tribute|night \d+|new year'?s|birthday|b-day|peacetown)\b/i;
function eventimTidyTitle_(name, venueConfig) {
  var parts = name.split(/\s*\|\s*/).map(function(p) { return p.trim(); }).filter(Boolean);
  var s = parts.filter(function(p, i) { return i === 0 || !EVENTIM_NOTE_RE_.test(p); }).join(' | ');
  s = s.replace(/\s+-\s+(?:sold out|new year'?s eve|sunday matinee series)\b!*\s*$/i, '');
  var at = s.toLowerCase().indexOf(' at ' + venueConfig.venue_name.toLowerCase());
  if (at > 0) s = s.substring(0, at).replace(/\s+live$/i, '');
  return s.trim() || name;
}

function eventimParseEvent(product, productGroup, venueOverride) {
  if (!product || !productGroup) return null;
  var topCat = productGroup.categories && productGroup.categories[0]
    ? productGroup.categories[0].name : '';
  var subCat = '';
  if (productGroup.categories && productGroup.categories.length > 1) {
    subCat = productGroup.categories[1].name || '';
  }
  var linkOnly = !!EVENTIM_SKIP_CATEGORIES[topCat] || subCat === 'Other Content';
  var liveAttr = (product.typeAttributes && product.typeAttributes.liveEntertainment) || {};
  var startStr = liveAttr.startDate || product.startDate || productGroup.startDate;
  if (!startStr) return null;
  var iso = startStr.substring(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;

  // Use only the HH:MM digits from the timestamp — ignore UTC offset.
  // Some US Eventim venues carry wrong offsets (e.g. -04:00 for a Pacific venue);
  // the local wall-clock time digits are always correct.
  var timeStr = '';
  if (startStr.length >= 16 && startStr.substring(11, 16) !== '00:00') {   // v2.88: 00:00 = no time given
    var tp = startStr.substring(11, 16);
    var hr = parseInt(tp.split(':')[0], 10), mn = tp.split(':')[1] || '00';
    var ampm = hr >= 12 ? 'pm' : 'am';
    hr = hr > 12 ? hr - 12 : (hr === 0 ? 12 : hr);
    timeStr = hr + (mn !== '00' ? ':' + mn : '') + ampm;
  }

  var loc = liveAttr.location || {};
  var venueName = venueOverride ? venueOverride.venue_name : (loc.name || '').trim();
  if (!venueName) return null;
  if (!venueOverride && venueName === venueName.toUpperCase() && venueName.length > 4) {
    venueName = venueName.replace(/\w\S*/g, function(w) {
      return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    });
  }

  var mapsUrl;
  if (venueOverride) {
    mapsUrl = venueOverride.maps || '';
  } else {
    var addrParts = [];
    if (loc.city)       addrParts.push(loc.city);
    if (loc.state)      addrParts.push(loc.state);
    if (loc.postalCode) addrParts.push(loc.postalCode);
    mapsUrl = 'https://maps.google.com/?q=' +
      encodeURIComponent(venueName + ', ' + addrParts.join(' '));
  }

  var rawName = (product.name || productGroup.name || '').trim();
  if (!rawName) return null;
  var titleSoldOut = /\bsold out\b/i.test(rawName);
  if (venueOverride && venueOverride.tidy) rawName = eventimTidyTitle_(rawName, venueOverride);
  // tidy venues: "Big Brother and the Holding Company" is one act.
  var bands = rawName.split(venueOverride && venueOverride.tidy
      ? /,\s*|\s+(?:(?:&|and)(?!\s+the\b)|\+|w\/|feat\.?|ft\.?|with|vs\.?)\s+/i
      : /,\s*|\s+(?:&|and|\+|w\/|feat\.?|ft\.?|with|vs\.?)\s+/i)
    .map(function(b) { return b.trim(); })
    .filter(function(b) { return b.length > 1; });
  if (!bands.length) bands = [rawName];

  var status = (product.status || productGroup.status || '').toLowerCase();
  var soldOut = status === 'soldout' || status === 'sold-out' || status === 'sold out' || titleSoldOut;
  var ticketUrl = product.link || productGroup.link || '';
  var sgTag = EVENTIM_GENRE_MAP[subCat] || null;
  var source = venueOverride ? venueOverride.source : 'eventim';

  var out = {
    date: iso, venue: venueName, maps_url: mapsUrl,
    _city: venueOverride ? (venueOverride.city || '') : (loc.city || ''),
    meta: timeStr, bands: bands, lk: ticketUrl, so: soldOut,
    _source: source,
  };
  if (sgTag) out._tmSg = sgTag;
  if (linkOnly) out._linkOnly = true;
  if (tmIsPackage_(rawName)) out._package = true;
  return out;
}

// ─── Dice.fm venue fetch (v2.23) ──────────────────────────────────────────────
//
// Hits Dice's internal REST API directly — same endpoint the official app uses.
// Requires no API key; public JSON, no auth needed.
//
// ENDPOINT: GET https://api.dice.fm/api/v1/events
//   ?type=venue
//   &perm_name=<venue-slug>          ← slug portion of dice.fm/venue/<slug>
//   &page=1
//   &per_page=100
//   &include_sold_out=true
//   &starting_after=<ISO date>
//
// RESPONSE (venue search):
//   { data: [ { id, name, status, perm_name, url, date, date_end,
//               lineup_details: [{ details: [{ name }] }],
//               venues: [{ name, city, address }],
//               ticket_types: [{ name, status, price }],
//               promoter: { name },
//               tags: [{ name }] } ] }
//
// NOTE on endpoint discovery: The v1 REST endpoint is what the Dice app itself
// uses and is confirmed by multiple third-party scrapers. The TicketsData
// wrapper (ticketsdata.com/dice-api) documents the response shape publicly.
// If Dice changes the endpoint, check Network tab on dice.fm/venue/* for the
// updated path pattern.
//
// HOW TO ADD MORE VENUES:
//   Copy the dice.fm/venue/<slug> URL for a venue, extract the slug, add a row
//   to DICE_VENUES below. 'source' becomes the ev.s tag in Bay Shows.

const DICE_API_BASE   = 'https://api.dice.fm/api/v1/events';
const DICE_DAYS_AHEAD = 180;

// Genre hint map: Dice tag names → Bay Shows SG2G keys
// Add more as you discover them from the tags[] field in responses.
const DICE_TAG_MAP = {
  'techno':        'techno',
  'house':         'house',
  'electronic':    'electronic',
  'deep house':    'deep house',
  'tech house':    'tech house',
  'minimal':       'minimal',
  'hard techno':   'hard techno',
  'drum and bass': 'drum and bass',
  'jungle':        'jungle',
  'dubstep':       'dubstep',
  'bass music':    'bass music',
  'ambient':       'ambient',
  'experimental':  'experimental',
  'noise':         'noise',
  'industrial':    'industrial',
  'punk':          'punk',
  'hardcore':      'hardcore',
  'post-punk':     'post-punk',
  'indie':         'indie',
  'rock':          'rock',
  'hip-hop':       'hip-hop',
  'r&b':           'r&b',
  'soul':          'soul',
  'funk':          'funk',
  'disco':         'disco',
  'jazz':          'jazz',
  'reggae':        'reggae',
  'ska':           'ska',
  'latin':         'latin',
  'pop':           'pop',
  'alternative':   'alternative',
  'folk':          'folk',
  'country':       'country',
  'club':          'club',
  'dj':            'club',
};

// Venue registry — add slugs from dice.fm/venue/<slug>
// 'genre_hint' pre-seeds the Dice tag → SG2G lookup for venues with
// strong genre identity (avoids misclassification when tags[] is sparse).
const DICE_VENUES = [
  { slug: 'halcyon-sf-mabv',        name: 'Halcyon',           city: 'San Francisco',
    genre_hint: 'techno',
    maps: 'https://maps.google.com/?q=114+Natoma+St+San+Francisco+CA+94105',
    source: 'halcyon' },
  { slug: 'crybaby-mxo7v',          name: 'Crybaby',           city: 'Oakland',
    genre_hint: 'house',
    maps: 'https://maps.google.com/?q=1928+Telegraph+Ave+Oakland+CA+94612',
    source: 'crybaby' },
  { slug: 'kilowatt-v9v6',          name: 'Kilowatt',          city: 'San Francisco',
    genre_hint: 'punk',
    maps: 'https://maps.google.com/?q=3160+16th+St+San+Francisco+CA+94103',
    source: 'kilowatt' },
  { slug: 'the-lab-bogk',           name: 'The Lab',           city: 'San Francisco',
    genre_hint: 'experimental',
    maps: 'https://maps.google.com/?q=2948+16th+St+San+Francisco+CA+94103',
    source: 'thelab' },
  { slug: 'the-knockout-3neg',      name: 'The Knockout',      city: 'San Francisco',
    genre_hint: 'punk',
    maps: 'https://maps.google.com/?q=3223+Mission+St+San+Francisco+CA+94110',
    source: 'knockout' },
  // v2.28: this is the Oakland Continental Club (1658 12th St), not SF.
  { slug: 'continental-club-nv3g8', name: 'Continental Club',  city: 'Oakland',
    genre_hint: null,
    maps: 'https://maps.google.com/?q=1658+12th+St+Oakland+CA+94607',
    source: 'continentalclub' },
];

// ─── Dice.fm venue fetch (v2.23 — __NEXT_DATA__ HTML parser) ─────────────────
//
// Dice.fm is Next.js SSR — event data is embedded in <script id="__NEXT_DATA__">.
// No API key needed. PATH: props.pageProps.profile.sections[N].events[]
//
// Event object shape (relevant fields):
//   perm_name                        → ticket URL slug
//   dates.event_start_date           → ISO with local TZ offset
//   summary_lineup.top_artists[].name → artist names
//   price.amount_from / price.amount → price in cents
//   about.highlights                 → [{type:"age_restriction", title:"21+"}]
//   status                           → "on-sale" | "sold-out" | "cancelled"

function fetchDice() {
  var allEvents = [];
  var today = formatLocalDate(new Date());
  DICE_VENUES.forEach(function(venueConfig) {
    var events = fetchDiceVenue(venueConfig, today);
    allEvents = allEvents.concat(events);
    Logger.log('fetchDice: ' + venueConfig.name + ' → ' + events.length + ' events');
  });
  Logger.log('fetchDice: ' + allEvents.length + ' total events across ' + DICE_VENUES.length + ' venues');
  return allEvents;
}

function fetchDiceVenue(venueConfig, today) {
  var url = 'https://dice.fm/venue/' + venueConfig.slug;
  var html = fetchUrl(url);
  if (!html) { Logger.log('fetchDiceVenue: no HTML for ' + venueConfig.name); return []; }
  return parseDiceVenueHtml(html, venueConfig, today);
}

// v2.29: split from fetchDiceVenue so the parser can run against saved pages
// (apps-script/test). Pure apart from Logger.
function parseDiceVenueHtml(html, venueConfig, today) {
  var match = html.match(/<script\s+id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!match) { Logger.log('fetchDiceVenue: __NEXT_DATA__ not found for ' + venueConfig.name); return []; }

  var data;
  try { data = JSON.parse(match[1]); }
  catch(e) { Logger.log('fetchDiceVenue: JSON parse error for ' + venueConfig.name + ': ' + e); return []; }

  // v2.28: take only the "upcoming" section. The old loop took the first section
  // with any events, so a venue with nothing on sale (Crybaby, Continental Club)
  // fell through to "Past events" and every row was dropped as past-dated, which
  // logged as 0/4 and 0/6 "parsed". Section keys seen 2026-12-05: 'upcoming', 'past'.
  var events = null, sectionKeys = [];
  try {
    var profile = data.props.pageProps.profile;
    var sections = profile.sections || [];
    for (var i = 0; i < sections.length; i++) {
      var key = String(sections[i].key || sections[i].title || '').toLowerCase();
      sectionKeys.push(key + ':' + ((sections[i].events || []).length));
      if (!events && /upcoming/.test(key) && sections[i].events) events = sections[i].events;
    }
    if (!events && profile.profile_has_events === false) {
      Logger.log('fetchDiceVenue: ' + venueConfig.name + ' has no upcoming DICE events (sections ' + sectionKeys.join(', ') + ')');
      return [];
    }
  } catch(e) { Logger.log('fetchDiceVenue: structure error for ' + venueConfig.name + ': ' + e); return []; }

  if (!events || !events.length) { Logger.log('fetchDiceVenue: no upcoming section for ' + venueConfig.name + ' (sections ' + sectionKeys.join(', ') + '); page shape may have changed'); return []; }

  var parsed = [];
  events.forEach(function(item) {
    var ev = diceParseEvent(item, venueConfig, today);
    if (ev) parsed.push(ev);
  });
  Logger.log('fetchDiceVenue: ' + venueConfig.name + ' → ' + parsed.length + '/' + events.length + ' parsed');
  return parsed;
}

// Manual diagnostic: run from the editor to see what each DICE venue page holds.
function probeDiceVenues() {
  DICE_VENUES.forEach(function(vc) {
    var html = fetchUrl('https://dice.fm/venue/' + vc.slug);
    if (!html) { Logger.log(vc.name + ': fetch failed'); return; }
    var m = html.match(/<script\s+id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (!m) { Logger.log(vc.name + ': no __NEXT_DATA__ (' + html.length + 'b)'); return; }
    try {
      var p = JSON.parse(m[1]).props.pageProps.profile;
      var secs = (p.sections || []).map(function(s) {
        var evs = s.events || [];
        return (s.key || s.title) + ':' + evs.length + (evs[0] ? ' first=' + ((evs[0].dates || {}).event_start_date || '?') + ' ' + evs[0].status : '');
      });
      Logger.log(vc.name + ': has_events=' + p.profile_has_events + ' venue="' + (p.venue && p.venue.address) + '" | ' + secs.join(' | '));
    } catch (e) { Logger.log(vc.name + ': parse error ' + e); }
  });
}

function diceParseEvent(item, venueConfig, today) {
  if (!item) return null;
  var status = (item.status || '').toLowerCase();
  if (status === 'cancelled' || status === 'canceled') return null;
  var soldOut = (status === 'sold-out' || status === 'sold_out' || status === 'soldout');  // v2.28: DICE uses 'sold-out'

  var startRaw = (item.dates && item.dates.event_start_date) || '';
  if (!startRaw) return null;
  var iso = startRaw.substring(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || iso < today) return null;

  var timeStr = '';
  if (startRaw.length >= 16) {
    var tp = startRaw.substring(11, 16), hr = parseInt(tp.split(':')[0], 10), mn = tp.split(':')[1] || '00';
    var ampm = hr >= 12 ? 'pm' : 'am';
    hr = hr > 12 ? hr - 12 : (hr === 0 ? 12 : hr);
    timeStr = hr + (mn !== '00' ? ':' + mn : '') + ampm;
  }

  var bands = [];
  var lineup = item.summary_lineup;
  if (lineup && lineup.top_artists && lineup.top_artists.length) {
    lineup.top_artists.forEach(function(a) { var n = (a.name || '').trim(); if (n.length > 1) bands.push(n); });
  }
  if (!bands.length) {
    var name = (item.name || '').trim();
    if (name) {
      var nb = name.split(/\s*(?:,|\/|\+|\bw\/|\b(?:feat|ft|with)\b\.?|&)\s*/i).map(function(b){return b.trim();}).filter(function(b){return b.length>1;});
      bands = nb.length ? nb : [name];
    }
  }
  if (!bands.length) return null;

  var priceStr = '';
  var priceObj = item.price || {};
  if (priceObj.amount_from > 0) priceStr = '$' + (priceObj.amount_from / 100).toFixed(0);
  else if (priceObj.amount > 0)  priceStr = '$' + (priceObj.amount / 100).toFixed(0);

  var ageStr = '';
  try {
    var hl = (item.about && item.about.highlights) || [];
    for (var hi = 0; hi < hl.length; hi++) {
      if (hl[hi].type === 'age_restriction') {
        var m = (hl[hi].title || '').match(/(\d+)\+/);
        if (m) { ageStr = m[1] + '+'; break; }
        if (/all ages/i.test(hl[hi].title)) { ageStr = 'all ages'; break; }
      }
    }
  } catch(e) {}

  var out = {
    date: iso, venue: venueConfig.name, maps_url: venueConfig.maps || '',
    _city: venueConfig.city,
    meta: [timeStr, priceStr, ageStr].filter(Boolean).join(' · '),
    bands: bands, lk: (item.perm_name || item.id) ? 'https://dice.fm/event/' + (item.perm_name || item.id) : '',  // v2.29: venue pages carry id, not perm_name
    so: soldOut, _source: venueConfig.source || 'dice',
  };
  if (venueConfig.genre_hint) out._tmSg = venueConfig.genre_hint;
  return out;
}

// ─── Date/time helpers ────────────────────────────────────────────────────────

// Parses Dice date strings into YYYY-MM-DD.
// Handles:
//   "2026-06-14T21:00:00"           (ISO local, v1 REST)
//   "2026-06-14T21:00:00-07:00"     (ISO with offset)
//   "Sat, 14 Jun 2026 at 21:00 (UTC-07:00)"   (human-readable, legacy)
//   "Thu, 23 Apr 2026 18:00 UTC"    (TicketsData wrapper format)
function diceParseDate(s) {
  if (!s) return null;
  // ISO prefix — most reliable
  var isoM = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoM) return isoM[1];
  // Human-readable: "Sat, 14 Jun 2026 ..."
  var humanM = s.match(/\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{4})\b/i);
  if (humanM) {
    var MON = { jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12 };
    var mo  = MON[humanM[2].toLowerCase().substring(0, 3)];
    if (mo) return humanM[3] + '-' + pad2(mo) + '-' + pad2(parseInt(humanM[1], 10));
  }
  return null;
}

// Extracts HH:MM[am/pm] from a Dice date string, or '' if absent.
function diceParseTime(s) {
  if (!s) return '';
  // ISO time portion: T21:00 → 9pm
  var isoT = s.match(/T(\d{2}):(\d{2})/);
  if (isoT) {
    var h = parseInt(isoT[1], 10), mn = isoT[2];
    var ap = h >= 12 ? 'pm' : 'am';
    h = h > 12 ? h - 12 : (h === 0 ? 12 : h);
    return h + (mn !== '00' ? ':' + mn : '') + ap;
  }
  // Human-readable: "at 21:00" or "18:00 UTC"
  var humanT = s.match(/\bat\s+(\d{1,2}):(\d{2})\b/i) || s.match(/\b(\d{2}):(\d{2})\s*(?:UTC|[+-]\d)/);
  if (humanT) {
    var h2 = parseInt(humanT[1], 10), mn2 = humanT[2];
    var ap2 = h2 >= 12 ? 'pm' : 'am';
    h2 = h2 > 12 ? h2 - 12 : (h2 === 0 ? 12 : h2);
    return h2 + (mn2 !== '00' ? ':' + mn2 : '') + ap2;
  }
  return '';
}

// ─── Test helper ──────────────────────────────────────────────────────────────
function testDiceFetch() {
  var events = fetchDice();
  Logger.log('testDiceFetch: ' + events.length + ' total events');
  events.slice(0, 20).forEach(function(ev) {
    Logger.log(
      ev.date + ' | ' + ev.venue + ' | ' + (ev.bands || []).join(', ') +
      ' | sg=' + (ev._tmSg || '-') +
      ' | t=' + (ev.meta || '').split(' · ')[0] +
      ' | lk=' + (ev.lk || '').substring(0, 60)
    );
  });
  // Venue breakdown
  var vcounts = {};
  events.forEach(function(ev) { vcounts[ev.venue] = (vcounts[ev.venue] || 0) + 1; });
  Logger.log('--- Venue counts ---');
  Object.keys(vcounts).sort().forEach(function(v) {
    Logger.log('  ' + vcounts[v] + '  ' + v);
  });
}

// ─── Eventbrite API ───────────────────────────────────────────────────────────
function fetchEventbrite(){if(!EB_API_KEY)return[];var allEvents=[],today=new Date(),startIso=apiWindowStartUtc_(today),future=new Date(today.getTime()+EB_DAYS_AHEAD*86400000),endIso=future.toISOString().substring(0,10)+'T23:59:59Z',headers={'Authorization':'Bearer '+EB_API_KEY},opts={muteHttpExceptions:true,headers:headers};EB_ORGANIZERS.forEach(function(org){if(!org.id)org.id=ebResolveOrganizerId(org.keyword)||'';});var todayLocal=formatLocalDate(today),offSeason=[],zeroOrgs=[];EB_ORGANIZERS.forEach(function(org){if(!org.id){Logger.log('fetchEventbrite: no organizer ID for "'+org.keyword+'" — skipping');return;}if(!ebInSeason_(org,todayLocal)){offSeason.push(org.name_hint);return;}var before=allEvents.length,page=1,hasMore=true;while(hasMore&&page<=10){Utilities.sleep(300);var url=EB_API_BASE+'/organizers/'+org.id+'/events/?status=live&start_date.range_start='+startIso+'&start_date.range_end='+endIso+'&expand=ticket_classes,venue&page='+page;try{var resp=UrlFetchApp.fetch(url,opts);var code=resp.getResponseCode();if(code===401){Logger.log('fetchEventbrite: 401 — check EB_API_KEY');return;}if(code===404){Logger.log('fetchEventbrite org 404: "'+org.keyword+'" id='+org.id);org.id='';return;}if(code!==200){Logger.log('fetchEventbrite org HTTP '+code+': "'+org.keyword+'"');break;}var data=JSON.parse(resp.getContentText());(data.events||[]).forEach(function(ev){var parsed=ebParseEvent(ev,org,'organizer');if(parsed)allEvents.push(parsed);});var pg=data.pagination||{};hasMore=!!(pg.has_more_items);Logger.log('fetchEventbrite org: '+org.name_hint+' p'+page+' — '+(data.events||[]).length+' events'+(hasMore?' (more)':''));page++;}catch(e){Logger.log('fetchEventbrite org error "'+org.keyword+'": '+e);break;}}if(allEvents.length===before)zeroOrgs.push(org.name_hint);});if(offSeason.length)Logger.log('fetchEventbrite: off-season, skipped: '+offSeason.join(', '));if(zeroOrgs.length)Logger.log('fetchEventbrite: in season but 0 events: '+zeroOrgs.join(', '));Logger.log('fetchEventbrite: '+allEvents.length+' total events');return allEvents;}

// True when org has no season, or todayIso (YYYY-MM-DD, local) falls inside it.
function ebInSeason_(org,todayIso){if(!org||!org.season)return true;var md=todayIso.substring(5,10),a=org.season.start,b=org.season.end;return a<=b?(md>=a&&md<=b):(md>=a||md<=b);}

function ebResolveOrganizerId(keyword){if(!keyword)return null;try{Utilities.sleep(300);var url=EB_API_BASE+'/events/search/?q='+encodeURIComponent(keyword)+'&location.address='+encodeURIComponent('San Francisco Bay Area CA')+'&location.within=60mi&categories='+EB_CATEGORY_ID+'&expand=organizer&page_size=10';var resp=UrlFetchApp.fetch(url,{muteHttpExceptions:true,headers:{'Authorization':'Bearer '+EB_API_KEY}});if(resp.getResponseCode()!==200){Logger.log('ebResolveOrganizerId: HTTP '+resp.getResponseCode()+' for "'+keyword+'"');return null;}var data=JSON.parse(resp.getContentText());var events=data.events||[];var kwWords=keyword.toLowerCase().replace(/[^a-z0-9 ]/g,'').split(/\s+/).filter(function(w){return w.length>3;});for(var i=0;i<events.length;i++){var org=events[i].organizer;if(!org||!org.id)continue;var orgName=(org.name||'').toLowerCase();var matchCount=kwWords.filter(function(w){return orgName.indexOf(w)!==-1;}).length;if(matchCount>=Math.min(2,kwWords.length)){Logger.log('ebResolveOrganizerId: "'+keyword+'" → id='+org.id+' name="'+org.name+'"');return org.id;}}Logger.log('ebResolveOrganizerId: no confident match for "'+keyword+'"');return null;}catch(e){Logger.log('ebResolveOrganizerId error "'+keyword+'": '+e);return null;}}

function ebResolveAllIds(){Logger.log('=== ebResolveAllIds: organizers ('+EB_ORGANIZERS.length+') ===');EB_ORGANIZERS.forEach(function(org){if(org.id){Logger.log('[org] '+org.keyword+' → already set: '+org.id);return;}var id=ebResolveOrganizerId(org.keyword);Logger.log('[org] PASTE: keyword="'+org.keyword+'" id="'+(id||'NOT FOUND')+'"');});Logger.log('=== ebResolveAllIds: done ===');}

function ebClassifyPerformer(name,defaultType,mbCache){if(!name)return false;if(/^dj[\s_]/i.test(name.trim()))return true;if(defaultType==='live')return false;var key=name.toLowerCase().replace(/[^a-z0-9]/g,'').substring(0,25);var entry=mbCache&&mbCache[key];if(entry&&entry.tags&&entry.tags.length){var tags=entry.tags.map(function(t){return(typeof t==='object'?t.name:t).toLowerCase().trim();});var hasLiveTag=tags.some(function(t){return EB_LIVE_MB_TAGS.some(function(lt){return t===lt||t.indexOf(lt)!==-1;});});if(hasLiveTag)return false;var djTags=['dj','disc jockey','electronic','techno','house','trance','edm','club','dance'];var hasDjTag=tags.some(function(t){return djTags.some(function(dt){return t===dt||t.indexOf(dt)!==-1;});});if(hasDjTag)return true;}return defaultType==='dj';}

function ebIsDjEvent(bands,defaultType,mbCache){if(!bands||!bands.length)return defaultType==='dj';var djCount=0;bands.forEach(function(b){if(ebClassifyPerformer(b,defaultType,mbCache))djCount++;});if(defaultType==='dj')return djCount>=1;if(defaultType==='live')return djCount>bands.length/2;return djCount>=bands.length/2;}

function ebApplyDjFlags(ebRaw,mbCache){var djCount=0;(ebRaw||[]).forEach(function(ev){var isDJ=ebIsDjEvent(ev.bands,ev._ebDefaultType,mbCache);ev._ebIsDJ=isDJ;if(isDJ){djCount++;if(!ev._tmSg)ev._tmSg=ebDjGenreHint(ev.bands,ev._ebDefaultType);}if(ev._ebParenTags&&ev._ebParenTags.length&&!ev._tmSg){ev._tmSg=ev._ebParenTags[0];}});Logger.log('ebApplyDjFlags: '+djCount+' DJ events, '+((ebRaw||[]).length-djCount)+' live events');}

function ebDjGenreHint(bands,defaultType){var nameText=(bands||[]).join(' ').toLowerCase();if(/techno|industrial|hard tech/.test(nameText))return'techno';if(/house/.test(nameText))return'house';if(/trance|psytrance/.test(nameText))return'trance';if(/drum.?and.?bass|dnb|jungle/.test(nameText))return'drum and bass';if(/dubstep|bass music/.test(nameText))return'dubstep';if(/disco|funk/.test(nameText))return'disco';if(/hip.?hop|rap/.test(nameText))return'hip-hop';if(/soul|r.?b/.test(nameText))return'soul';return defaultType==='dj'?'club':null;}

function ebParseEvent(eventObj,source,sourceType){
  if(!eventObj)return null;
  if(sourceType==='organizer'){var v=eventObj.venue;if(!v||!v.address)return null;
  var cityName=(v.address.city||'').toLowerCase();
  var bayAreaCities=['san francisco','oakland','berkeley','san jose','palo alto','san mateo','redwood city','sunnyvale','mountain view','santa clara','milpitas','fremont','hayward','daly city','south san francisco','san rafael','novato','petaluma','santa rosa','sebastopol','sausalito','mill valley','concord','walnut creek','pleasant hill','richmond','el cerrito','emeryville','alameda','san leandro','livermore','pleasanton','dublin','union city','newark','santa cruz','capitola','bolinas'];
  if(cityName&&bayAreaCities.indexOf(cityName)===-1)return null;}
  var start=eventObj.start||{},startLocal=start.local||start.utc||'';
  if(!startLocal)return null;
  var iso=startLocal.substring(0,10);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(iso))return null;
  var timeStr='';
  if(startLocal.length>=16){var tp=startLocal.substring(11,16),hr=parseInt(tp.split(':')[0],10),mn=tp.split(':')[1]||'00';var ampm=hr>=12?'pm':'am';hr=hr>12?hr-12:(hr===0?12:hr);timeStr=hr+(mn!=='00'?':'+mn:'')+ampm;}var venue=eventObj.venue||{},venueName=(venue.name||source.name_hint||'Unknown').trim(),address=venue.address||{},atHome=ebAtOrgHome_(venueName,address,source),mapsUrl=atHome?(source.maps||''):'';
  if(!mapsUrl&&address.address_1){mapsUrl='https://maps.google.com/?q='+encodeURIComponent(address.address_1+' '+(address.city||'')+' '+(address.region||'')+' '+(address.postal_code||''));}var rawTitle=((eventObj.name&&eventObj.name.text)||'').trim();
  if(!rawTitle)return null;
  var title=rawTitle;
  if(/^SET[:\s]/i.test(title))title=title.replace(/^SET[:\s]+/i,'');var parenTags=[],parenRe=/\(([^)]+)\)/g,parenMatch;while((parenMatch=parenRe.exec(title))!==null){var inner=parenMatch[1].trim().toLowerCase();
  if(inner.length>1&&inner.length<40)parenTags.push(inner);}title=title.replace(/\([^)]+\)/g,'').trim();var suffixPatterns=[/\s*[-–]\s*$/,/\s+360\s+experience.*$/i,/\s+all\s+night\s+long\s*$/i,/\s+afterparty\s*$/i,/\s+day\s+party\s*$/i,/\s+block\s+party\s*$/i,/\s+boat\s+party\s*$/i,/\s+rooftop\s+party\s*$/i,/\s+presents.*$/i,/\s+pres\.\s*.*$/i,/\s+tour\s*$/i,/\s+live\s+at.*$/i,/\s+in\s+sf\s*$/i,/\s+in\s+san\s+francisco\s*$/i,/\s+in\s+oakland\s*$/i,/\s*-\s*open\s+to\s+all\s+ages.*$/i,/\s*[-–]\s*free\s+entry.*$/i,/\s+w\/\s+special\s+guests?.*$/i,/\s+w\/\s+friends.*$/i,/\s+\+\s*more\s*$/i,/\s+\+\s*friends\s*$/i,/\s+&\s+friends\s*$/i,/\s+special\s+guests?.*$/i];suffixPatterns.forEach(function(re){title=title.replace(re,'').trim();});var bands=title.split(/\s*(?:,|\/|\+|w\/|feat\.?|ft\.?|with|&)\s*/i).map(function(b){return b.trim();}).filter(function(b){return b.length>1;});if(!bands.length)bands=[title];var JUNK_BANDS={'sf':true,'san francisco':true,'oakland':true,'bay area':true,'tba':true,'tbd':true,'special guest':true,'special guests':true,'more':true,'and more':true,'and friends':true};bands=bands.filter(function(b){return!JUNK_BANDS[b.toLowerCase()];});if(!bands.length)return null;var price='';if(eventObj.is_free)price='free';else if(eventObj.ticket_classes&&eventObj.ticket_classes.length){var minCents=null;eventObj.ticket_classes.forEach(function(tc){if(tc.cost&&tc.cost.value&&(minCents===null||tc.cost.value<minCents))minCents=tc.cost.value;});if(minCents!==null)price='$'+(minCents/100).toFixed(0);}var ticketUrl=eventObj.url||'';
return{date:iso,venue:venueName,maps_url:mapsUrl,_city:address.city||source.city||'',meta:timeStr+(price?' · '+price:''),bands:bands,lk:ticketUrl,so:!!eventObj.is_sold_out,age:'',_source:source.source,_ebDefaultType:source.default_type||'mixed',_ebParenTags:parenTags,_venueLoc:ebVenueLoc_(address)};
}

// v2.49: Eventbrite gives each event's own venue address with coordinates.
// An organizer can sell a show away from its home room (15Utah's "WAREHOUSE"
// is 344 Tully Rd, San Jose), so:
//   - the org's fixed maps link is used only when the show is at the org's
//     home venue (same city, venue name contains name_hint); otherwise the
//     link is built from Eventbrite's address;
//   - the address and coordinates ride along as _venueLoc, and classifyEvent
//     uses them only when the venue registry has no coordinates for the venue.
//     The registry always wins; geocoding then has nothing left to do.
function ebAtOrgHome_(venueName,address,source){
  if(!source||!source.maps)return false;
  var c=String(address&&address.city||'').toLowerCase().trim(),oc=String(source.city||'').toLowerCase().trim();
  if(c&&oc&&c!==oc)return false;
  var hint=String(source.name_hint||'').toLowerCase().trim(),vn=String(venueName||'').toLowerCase();
  return !hint||!vn||vn.indexOf(hint)!==-1;
}
function ebVenueLoc_(address){
  if(!address)return undefined;
  var lat=parseFloat(address.latitude),lng=parseFloat(address.longitude);
  if(!isFinite(lat)||!isFinite(lng)||(lat===0&&lng===0))return undefined;
  if(typeof GEOCODE_BOX!=='undefined'&&(lat<GEOCODE_BOX.s||lat>GEOCODE_BOX.n||lng<GEOCODE_BOX.w||lng>GEOCODE_BOX.e))return undefined;
  var loc={lat:Math.round(lat*1e5)/1e5,lng:Math.round(lng*1e5)/1e5};
  if(address.address_1)loc.addr=String(address.address_1).trim();
  return loc;
}
// Registry fields win; source coordinates fill in only when the registry has none.
function withSourceVenueLoc_(vm,loc){
  vm=vm||{};
  if(!loc||(vm.lat!=null&&vm.lat!==''&&vm.lng!=null&&vm.lng!==''))return vm;
  var out={};Object.keys(vm).forEach(function(k){out[k]=vm[k];});
  out.lat=loc.lat;out.lng=loc.lng;
  if(!out.addr&&loc.addr)out.addr=loc.addr;
  return out;
}
function testEbFetch(){var allEvents=fetchEventbrite();Logger.log('Total EB events fetched: '+allEvents.length);allEvents.slice(0,5).forEach(function(ev){Logger.log(ev.date+' | '+ev.venue+' | '+(ev.bands||[]).join(', ')+' | '+ev._source);});}
function testEventimFetch(){var events=fetchEventim();Logger.log('Total Eventim events fetched: '+events.length);events.slice(0,15).forEach(function(ev){Logger.log(ev.date+' | '+ev.venue+' | '+(ev.bands||[]).join(', ')+' | sg='+(ev._tmSg||'-')+' | lk='+(ev.lk||'').substring(0,70));});var venueCounts={};events.forEach(function(ev){venueCounts[ev.venue]=(venueCounts[ev.venue]||0)+1;});Logger.log('--- Venue distribution ---');Object.keys(venueCounts).sort(function(a,b){return venueCounts[b]-venueCounts[a];}).forEach(function(v){Logger.log('  '+venueCounts[v]+'  '+v);});}

// ─── SeatGeek API ─────────────────────────────────────────────────────────────
function fetchSeatgeek(){if(!SG_API_KEY)return[];var allEvents=[],today=new Date(),startIso=apiWindowStartUtc_(today).substring(0,19),future=new Date(today.getTime()+180*86400000),endIso=future.toISOString().substring(0,10);SG_VENUES.forEach(function(v){if(!v.id){var id=sgResolveVenueId(v.keyword);if(!id){Logger.log('fetchSeatgeek: no venue ID for "'+v.keyword+'" — skipping');return;}v.id=id;}var page=1,hasMore=true;while(hasMore&&page<=5){Utilities.sleep(300);var url=SG_API_BASE+'/events?client_id='+SG_API_KEY+'&venue.id='+v.id+'&datetime_utc.gte='+startIso+'&datetime_utc.lte='+endIso+'&per_page=50&page='+page;try{var resp=UrlFetchApp.fetch(url,{muteHttpExceptions:true});if(resp.getResponseCode()!==200){Logger.log('fetchSeatgeek HTTP '+resp.getResponseCode()+' for venue '+v.keyword);break;}var data=JSON.parse(resp.getContentText());(data.events||[]).forEach(function(ev){var parsed=sgParseEvent(ev,v);if(parsed)allEvents.push(parsed);});var meta=data.meta||{};hasMore=(meta.page||1)*(meta.per_page||50)<(meta.total||0);page++;}catch(e){Logger.log('fetchSeatgeek error venue "'+v.keyword+'": '+e);break;}}});Logger.log('fetchSeatgeek: '+allEvents.length+' total events');return allEvents;}

function sgResolveVenueId(keyword){if(!keyword)return null;try{Utilities.sleep(300);var url=SG_API_BASE+'/venues?client_id='+SG_API_KEY+'&q='+encodeURIComponent(keyword)+'&per_page=5';var resp=UrlFetchApp.fetch(url,{muteHttpExceptions:true});if(resp.getResponseCode()!==200)return null;var data=JSON.parse(resp.getContentText()),venues=data.venues||[];if(!venues.length)return null;var kwWords=keyword.toLowerCase().split(/\s+/).filter(function(w){return w.length>2;});for(var i=0;i<venues.length;i++){var name=(venues[i].name||'').toLowerCase();var matched=kwWords.filter(function(w){return name.indexOf(w)!==-1;}).length;if(matched>=Math.min(2,kwWords.length)){Logger.log('sgResolveVenueId: "'+keyword+'" → '+venues[i].id+' ('+venues[i].name+')');return venues[i].id;}}return null;}catch(e){Logger.log('sgResolveVenueId error "'+keyword+'": '+e);return null;}}

function sgParseEvent(eventObj,venueConfig){if(!eventObj)return null;var dt=eventObj.datetime_local||eventObj.datetime_utc||'';if(!dt)return null;var iso=dt.substring(0,10);if(!/^\d{4}-\d{2}-\d{2}$/.test(iso))return null;var timeStr='';if(dt.length>=16){var tp=dt.substring(11,16),hr=parseInt(tp.split(':')[0],10),mn=tp.split(':')[1]||'00';var ampm=hr>=12?'pm':'am';hr=hr>12?hr-12:(hr===0?12:hr);timeStr=hr+(mn!=='00'?':'+mn:'')+ampm;}var bands=(eventObj.performers||[]).map(function(p){return(p.name||'').trim();}).filter(Boolean);if(!bands.length){var title=eventObj.title||eventObj.short_title||'';bands=title.split(/\s*(?:,|&|\b(?:with|feat|vs)\b\.?|\+)\s*/i).map(function(b){return b.trim();}).filter(Boolean);}if(!bands.length)return null;var ticketUrl=eventObj.url||'',price='';if(eventObj.stats){var lp=eventObj.stats.lowest_price;if(lp&&lp>0)price='$'+lp;}var sgTag=null;if(eventObj.taxonomies&&eventObj.taxonomies.length){var top=eventObj.taxonomies[0].name||'';
if(TM_GENRE_MAP[top]&&TM_GENRE_MAP[top].sg)sgTag=TM_GENRE_MAP[top].sg.toLowerCase();}
var isSports = (eventObj.taxonomies && eventObj.taxonomies.length &&
  (eventObj.taxonomies[0].name || '').toLowerCase() === 'sports');
  return{date:iso,venue:venueConfig.name,maps_url:venueConfig.maps||'',_city: venueConfig.city,meta:timeStr+(price?' · '+price:''),bands:bands,lk:ticketUrl,so:false,_source:venueConfig.source||'seatgeek',_tmSg:sgTag, _isSports: isSports, _sgType: (eventObj.taxonomies && eventObj.taxonomies.length && eventObj.taxonomies[0].name) || eventObj.type || ''};}

// ─── Ticketmaster API ─────────────────────────────────────────────────────────
// v2.83: a ticket for several nights ("Three (3) Show Ticket", "2-Day Pass").
function tmIsPackage_(name){return /\b(?:\d+|two|three|four|five)[\s()\d-]*(?:show|day|night)s?\s+(?:ticket|pass|package)/i.test(name||'');}
function fetchTicketmaster(){if(!TM_API_KEY)return[];var allEvents=[],packages=[],today=new Date(),startIso=apiWindowStartUtc_(today),future=new Date(today.getTime()+TM_DAYS_AHEAD*86400000),endIso=future.toISOString().substring(0,19)+'Z';TM_VENUES.forEach(function(v){if(!v.id){var id=tmResolveVenueId(v.keyword);if(!id){Logger.log('fetchTicketmaster: no venue ID for "'+v.keyword+'" — skipping');return;}v.id=id;}var page=0,totalPages=1;while(page<totalPages&&page<5){Utilities.sleep(300);var url=TM_API_BASE+'/events.json?apikey='+TM_API_KEY+'&venueId='+v.id+'&startDateTime='+startIso+'&endDateTime='+endIso+'&size=50&page='+page;try{var resp=UrlFetchApp.fetch(url,{muteHttpExceptions:true});if(resp.getResponseCode()!==200){Logger.log('fetchTicketmaster HTTP '+resp.getResponseCode()+' for venue '+v.keyword);break;}var data=JSON.parse(resp.getContentText());var events=data._embedded&&data._embedded.events||[];events.forEach(function(ev){var parsed=tmParseEvent(ev,v);if(parsed)(tmIsPackage_(ev.name)?packages:allEvents).push(parsed);});var pg=data.page||{};totalPages=pg.totalPages||1;page++;}catch(e){Logger.log('fetchTicketmaster error venue "'+v.keyword+'": '+e);break;}}});allEvents=allEvents.concat(packages);Logger.log('fetchTicketmaster: '+allEvents.length+' total events');return allEvents;}

function tmResolveVenueId(keyword){if(!keyword)return null;try{Utilities.sleep(300);var url=TM_API_BASE+'/venues.json?apikey='+TM_API_KEY+'&keyword='+encodeURIComponent(keyword)+'&size=5';var resp=UrlFetchApp.fetch(url,{muteHttpExceptions:true});if(resp.getResponseCode()!==200)return null;var data=JSON.parse(resp.getContentText());var venues=data._embedded&&data._embedded.venues||[];if(!venues.length)return null;var kwWords=keyword.toLowerCase().split(/\s+/).filter(function(w){return w.length>2;});for(var i=0;i<venues.length;i++){var name=(venues[i].name||'').toLowerCase();var matched=kwWords.filter(function(w){return name.indexOf(w)!==-1;}).length;if(matched>=Math.min(2,kwWords.length)){Logger.log('tmResolveVenueId: "'+keyword+'" → '+venues[i].id+' ('+venues[i].name+')');return venues[i].id;}}return null;}catch(e){Logger.log('tmResolveVenueId error "'+keyword+'": '+e);return null;}}

var TM_PLACEHOLDER_ACT=/^(?:movies?|films?|movie night|film screening)$/i;
function tmParseEvent(eventObj,venueConfig){
  if(!eventObj)return null;var dates=eventObj.dates||{},start=dates.start||{},iso=start.localDate||'';
  if(!iso||!/^\d{4}-\d{2}-\d{2}$/.test(iso))
  return null;var timeStr='';
  if(start.localTime){var tp=start.localTime.substring(0,5),hr=parseInt(tp.split(':')[0],10),mn=tp.split(':')[1]||'00';var ampm=hr>=12?'pm':'am';hr=hr>12?hr-12:(hr===0?12:hr);timeStr=hr+(mn!=='00'?':'+mn:'')+ampm;}
  var attractions=eventObj._embedded&&eventObj._embedded.attractions||[];
  var bands=attractions.map(function(a){return(a.name||'').trim();}).filter(Boolean);
  // v2.84: a placeholder act says nothing; the event name does.
  if(bands.length&&eventObj.name&&bands.every(function(b){return TM_PLACEHOLDER_ACT.test(b);}))bands=[eventObj.name.trim()];
  if(!bands.length){bands=(eventObj.name||'').split(/\s*(?:,|&|\b(?:with|feat|vs)\b\.?|\+)\s*/i).map(function(b){return b.trim();}).filter(Boolean);}
  if(!bands.length)
  return null;var ticketUrl=eventObj.url||'',price='';
  if(eventObj.priceRanges&&eventObj.priceRanges.length){var pr=eventObj.priceRanges[0];if(pr.min)price='$'+pr.min;}var tmSg=null;if(eventObj.classifications&&eventObj.classifications.length){var cls=eventObj.classifications[0],genreName=(cls.genre&&cls.genre.name)||'';
  if(TM_GENRE_MAP[genreName]&&TM_GENRE_MAP[genreName].sg)tmSg=TM_GENRE_MAP[genreName].sg.toLowerCase();}
  var isSports = false, tmSeg = '', tmGenre = '';
  if (eventObj.classifications && eventObj.classifications.length) {
  var seg = eventObj.classifications[0].segment;
  if (seg && seg.name === 'Sports') isSports = true;
  tmSeg = (seg && seg.name) || '';
  tmGenre = (eventObj.classifications[0].genre && eventObj.classifications[0].genre.name) || '';
}return{date:iso,venue:venueConfig.name,maps_url:venueConfig.maps||'',_city: venueConfig.city,meta:timeStr+(price?' · '+price:''),bands:bands,lk:ticketUrl,so:false,_source:venueConfig.source||'ticketmaster',_tmSg:tmSg, _isSports: isSports, _tmSeg: tmSeg, _tmGenre: tmGenre };}

// Yoshi's parser: see Yoshis.js (v2.41).

// ─── Paramount parser ─────────────────────────────────────────────────────────
// v2.26: rewritten. The site (carbonhouse CMS) no longer emits <article class="event">.
// Instead of keying on class names, anchor on what is stable in the rendered page:
//   - every card links to /events/detail/<slug> (image, title and "More Info" links)
//   - every card shows its date as "Dec. 5 | 2026" (often split across <span>s)
//   - title is the card's <h3>; time is "Event Starts 3:00 PM"
// Each card is the HTML between the last detail link of the previous card and the
// last detail link of this one, so a featured slider repeating the same URLs earlier
// in the page cannot misalign cards.
var PARAMOUNT_BASE = 'https://www.paramountoakland.org';
// Tags -> spaces so "<span>Dec.</span><span>5</span>" still reads "Dec. 5".
function paramountText_(h){return decodeHtml(String(h||'').replace(/<(script|style)\b[\s\S]*?<\/\1>/gi,' ').replace(/<[^>]+>/g,' ')).replace(/\s+/g,' ');}
function parseParamount(html){
  if(!html)return[];
  var linkRe=/href\s*=\s*["']((?:https?:\/\/(?:www\.)?paramountoakland\.org)?\/events\/detail\/[^"'#?]+)[^"']*["']/gi;
  var lastPos={},order=[],m;
  while((m=linkRe.exec(html))!==null){
    var path=m[1].replace(/^https?:\/\/(?:www\.)?paramountoakland\.org/i,'');
    if(!(path in lastPos))order.push(path);
    lastPos[path]=m.index+m[0].length;
  }
  order.sort(function(a,b){return lastPos[a]-lastPos[b];});
  var MONTHS={jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12};
  // "Dec. 5 | 2026", "December 5, 2026", or a run "Dec. 19 - 20 | 2026" (start date kept).
  var dateRe=/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s*[-\u2013]\s*(?:[a-z]{3,9}\.?\s+)?\d{1,2}(?:st|nd|rd|th)?)?\s*(?:\||,)?\s*(\d{4})\b/i;
  var events=[],prevEnd=0,seen={};
  order.forEach(function(path){
    var end=lastPos[path],block=html.substring(prevEnd,end);prevEnd=end;
    // Prefer the first date after this card's first detail link (its image link); fall
    // back to the last date before it (cards whose image is not linked).
    var cut=block.indexOf(path),last=null;
    if(cut<0)cut=0;
    var tailText=paramountText_(block.substring(cut)),headText=paramountText_(block.substring(0,cut));
    last=tailText.match(dateRe);
    if(!last){var hd,hre=new RegExp(dateRe.source,'ig');while((hd=hre.exec(headText))!==null)last=hd;}
    if(!last)return;
    var text=tailText;
    var mo=MONTHS[last[1].toLowerCase()],day=parseInt(last[2],10);
    if(!mo||day<1||day>31)return;
    var iso=last[3]+'-'+pad2(mo)+'-'+pad2(day);
    var title='',hm=block.match(/<h3\b[^>]*>[\s\S]*?<\/h3>/gi);
    if(hm)title=stripHtml(hm[hm.length-1].replace(/^<h3\b[^>]*>|<\/h3>$/gi,''));
    if(!title){
      var esc=path.replace(/[.*+?^${}()|[\]\\\/]/g,'\\$&');
      var aRe=new RegExp('<a\\b[^>]*'+esc+'[^>]*>([\\s\\S]*?)<\\/a>','gi'),am;
      while((am=aRe.exec(block))!==null){var t=stripHtml(am[1]);if(t&&!/^(more info|buy tickets|tickets)$/i.test(t)){title=t;break;}}
    }
    if(!title)return;
    var key=iso+'|'+path;if(seen[key])return;seen[key]=true;
    var tm=text.match(/Event Starts\s+(\d{1,2}(?::\d{2})?\s*[AP]M)/i)||text.match(/\b(\d{1,2}:\d{2}\s*[AP]M)\b/i);
    events.push({date:iso,venue:'Paramount Theatre',maps_url:'https://maps.google.com/?q=2025+Broadway+Oakland+CA+94612',_city:'Oakland',
      meta:tm?tm[1].toLowerCase().replace(/\s+/g,''):'',bands:[title],lk:PARAMOUNT_BASE+path,so:false,_source:'paramount'});
  });
  Logger.log('parseParamount: '+events.length+' events');
  return events;
}

function fetchDnaLounge(){var url='https://www.dnalounge.com/calendar/ical.ics';try{var resp=UrlFetchApp.fetch(url,{muteHttpExceptions:true});if(resp.getResponseCode()!==200){Logger.log('fetchDnaLounge: HTTP '+resp.getResponseCode());return[];}var ics=resp.getContentText();var events=[],eventBlocks=ics.split('BEGIN:VEVENT');eventBlocks.slice(1).forEach(function(block){var endIdx=block.indexOf('END:VEVENT');if(endIdx>0)block=block.substring(0,endIdx);var summary=(block.match(/SUMMARY:([^\r\n]+)/)||[])[1]||'';var dtstart=(block.match(/DTSTART(?:;[^:]+)?:([^\r\n]+)/)||[])[1]||'';var url=(block.match(/URL:([^\r\n]+)/)||[])[1]||'';if(!summary||!dtstart)return;var iso=dtstart.length>=8?(dtstart.substring(0,4)+'-'+dtstart.substring(4,6)+'-'+dtstart.substring(6,8)):'';if(!iso)return;var bands=summary.split(/\s*(?:,|&|\b(?:with|feat|vs)\b\.?|\+)\s*/i).map(function(b){return b.trim();}).filter(Boolean);
events.push({date:iso,venue:'DNA Lounge',maps_url:'https://maps.google.com/?q=375+Eleventh+St+San+Francisco+CA+94103',_city:'San Francisco',meta:'',bands:bands,lk:url,so:false,_source:'dnalounge'});
});Logger.log('fetchDnaLounge: '+events.length+' events');return events;}catch(e){Logger.log('fetchDnaLounge error: '+e);return[];}}

// ─── Riotlist parser (v2.22 — restored from v2.20) ───────────────────────────
// v2.21 had regressed to a line-by-line <h2>+<tr>/<td> parser.
// Correct parser: <ul class="day"> / <ul class="show"> list structure.
function parseRiotlist(html) {
  const events = [];
  const chunks = html.split(/<ul\b[^>]*class\s*=\s*["']day["'][^>]*>/i);
  for (var i = 1; i < chunks.length; i++) {
    const chunk = chunks[i];
    const dli = chunk.match(/<li\b[^>]*class\s*=\s*["']date["'][^>]*>([\s\S]*?)<\/li>/i);
    if (!dli) continue;
    const iso = parseRiotlistDate(stripHtml(dli[1]));
    if (!iso) continue;
    const sp = /<ul\b[^>]*class\s*=\s*["']show["'][^>]*>([\s\S]*?)<\/ul>/gi;
    let sm;
    while ((sm = sp.exec(chunk)) !== null) {
      const show = sm[1];
      const ml = show.match(/<li\b[^>]*class\s*=\s*["']meta["'][^>]*>([\s\S]*?)<\/li>/i);
      if (!ml) continue;
      let venue = '', murl = '', al = ml[1];
      const vl = ml[1].match(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
      if (vl) { venue = stripHtml(vl[2]); murl = decodeHtml(vl[1]); al = ml[1].replace(vl[0], ''); }
      const mt = stripHtml(al).replace(/^[\s\u00b7\u2022]+/, '').trim();
      const bands = [];
      const lp = /<li\b([^>]*)>([\s\S]*?)<\/li>/gi;
      let lm;
      while ((lm = lp.exec(show)) !== null) {
        if (/\bclass\s*=\s*["'][^"']*\bmeta\b[^"']*["']/i.test(lm[1])) continue;
        const b = stripHtml(lm[2]);
        if (!b) continue;
        // v2.25: venue-site feeds (e.g. Bottom of the Hill) emit "A ~ B ~ C"
        if (b.indexOf('~') !== -1) {
          b.split(/\s*~\s*/).forEach(function(p) { p = p.trim(); if (p) bands.push(p); });
        } else {
          bands.push(b);
        }
      }
      events.push({ date: iso, venue: venue, maps_url: murl, meta: mt, bands: bands });
    }
  }
  Logger.log('parseRiotlist: ' + events.length + ' events');
  return events;
}

// ─── The List via foopee.com (v2.27) ──────────────────────────────────────────
// riotlist.com sits behind a Cloudflare managed challenge that Apps Script cannot
// pass (see probeListSources). foopee.com is Graham Spencer's long-running WWW
// mirror of Steve Koepke's "The List" (the Koepke feed riotlist itself merged), and
// it serves plain HTML. The index links by-date.N.html pages, one per week; each
// page is a list of day headers ("Fri Dec 5") followed by show lines:
//   <li><a href="by-club.N.html#..">Bottom of the Hill, S.F.</a>
//       <a href="by-band.N.html#..">Band A</a>, <a ..>Band B</a> a/a $15 7:30pm/8pm
// Output matches parseRiotlist() ({date, venue, maps_url, meta, bands}), so the
// rest of the pipeline (consolidateRiotlist, merge, event ids) is unchanged.
var FOOPEE_BASE = 'http://www.foopee.com/punk/the-list/';
var FOOPEE_MAX_PAGES = 60;   // weekly pages; The List runs months ahead
var FOOPEE_CITY = { 's.f.': 'San Francisco', 'sf': 'San Francisco', 's.f': 'San Francisco',
                    'oakland': 'Oakland', 'berkeley': 'Berkeley', 'san jose': 'San Jose' };

function foopeePageLinks_(html, into, seen) {
  var m, re = /href\s*=\s*["']?(by-date\.\d+\.html)/gi;
  while ((m = re.exec(html || '')) !== null) {
    if (!seen[m[1]]) { seen[m[1]] = true; into.push(m[1]); }
  }
}

// Collects by-date.N.html links from the index and from page 0 (each page also
// carries the week nav), then fetches all pages in parallel with fetchAll.
function fetchFoopee() {
  var idx = fetchUrl(FOOPEE_BASE);
  if (!idx) return [];
  var pages = [], seen = {};
  foopeePageLinks_(idx, pages, seen);
  if (!seen['by-date.0.html']) { seen['by-date.0.html'] = true; pages.unshift('by-date.0.html'); }
  var p0 = fetchUrl(FOOPEE_BASE + 'by-date.0.html');
  foopeePageLinks_(p0, pages, seen);
  pages.sort(function(a, b) { return parseInt(a.match(/\d+/)[0], 10) - parseInt(b.match(/\d+/)[0], 10); });
  pages = pages.slice(0, FOOPEE_MAX_PAGES);
  var reqs = pages.map(function(p) { return { url: FOOPEE_BASE + p, muteHttpExceptions: true, followRedirects: true }; });
  var resps = [];
  try { resps = UrlFetchApp.fetchAll(reqs); } catch (e) { Logger.log('fetchFoopee fetchAll error: ' + e); }
  var events = [], ok = 0;
  resps.forEach(function(r, i) {
    if (r.getResponseCode() !== 200) { Logger.log('fetchFoopee HTTP ' + r.getResponseCode() + ' ' + pages[i]); return; }
    ok++;
    events = events.concat(parseFoopeeByDate(r.getContentText()));
  });
  Logger.log('fetchFoopee: ' + ok + '/' + pages.length + ' pages, ' + events.length + ' events');
  return events;
}

function parseFoopeeByDate(html, todayOpt) {
  var MON = { jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12 };
  var today = todayOpt || new Date(), curYear = today.getFullYear(), curMonth = today.getMonth() + 1;
  var events = [], curDate = null;
  var chunks = String(html || '').split(/<li\b[^>]*>/i);
  for (var i = 1; i < chunks.length; i++) {
    var chunk = chunks[i].split(/<\/li>|<ul\b|<\/ul>/i)[0];
    var club = chunk.match(/<a\b[^>]*href\s*=\s*["']?[^"'>]*by-club[^>]*>([\s\S]*?)<\/a>/i);
    if (!club) {
      var dm = stripHtml(chunk).match(/^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\b/i);
      if (dm) {
        var mo = MON[dm[1].toLowerCase()], day = parseInt(dm[2], 10);
        // The List has no years: a month more than one behind the current one is next year.
        var yr = (mo < curMonth - 1) ? curYear + 1 : curYear;
        curDate = yr + '-' + pad2(mo) + '-' + pad2(day);
      }
      continue;
    }
    if (!curDate) continue;
    var full = stripHtml(club[1]), comma = full.lastIndexOf(',');
    var venue = comma > 0 ? full.substring(0, comma).trim() : full;
    var cityRaw = comma > 0 ? full.substring(comma + 1).trim() : '';
    var city = FOOPEE_CITY[cityRaw.toLowerCase()] || cityRaw;
    var rest = chunk.substring(club.index + club[0].length);
    var bands = [], bm, bre = /<a\b[^>]*by-band[^>]*>([\s\S]*?)<\/a>/gi, lastEnd = 0;
    while ((bm = bre.exec(rest)) !== null) {
      var b = decodeHtml(stripHtml(bm[1]));   // foopee double-encodes: &amp;amp;
      if (b) bands.push(b);
      lastEnd = bm.index + bm[0].length;
    }
    var tail = decodeHtml(stripHtml(rest.substring(lastEnd)));
    if (!bands.length) {
      // No band links: "Band A, Band B a/a $10 8pm" — split names off before the details.
      var dIdx = tail.search(/\s(?:a\/a|\d{1,2}\+|\$|free\b|\d{1,2}(?::\d{2})?\s*(?:am|pm))/i);
      var names = dIdx >= 0 ? tail.substring(0, dIdx) : tail;
      bands = names.split(/\s*,\s*/).map(function(s) { return s.trim(); }).filter(Boolean);
      tail = dIdx >= 0 ? tail.substring(dIdx) : '';
    }
    var meta = tail.replace(/^[\s,]+/, '').replace(/(?:\s+[#@$^*]+)+\s*$/, '').trim();
    if (!venue || !bands.length) continue;
    events.push({ date: curDate, venue: venue,
      maps_url: 'https://maps.google.com/?q=' + encodeURIComponent(venue + (city ? ', ' + city : '')),
      // v2.27.1: carry the city explicitly. extractCity() reads the maps query as
      // "Venue, City, CA" and takes the second-to-last part, which for foopee's
      // "Venue, City" is the venue name (so every unregistered venue fell back to SF).
      _city: city, meta: meta, bands: bands });
  }
  return events;
}

// Primary "The List" feed for the build: foopee, then riotlist if foopee is empty.
// v2.29: the returned array carries .origin ('foopee' | 'riotlist') so events can
// be labeled with where they really came from (feed field s).
function fetchListRaw() {
  var ev = fetchFoopee();
  if (ev.length) { ev.origin = 'foopee'; return ev; }
  var html = fetchUrl(RL_URL);
  var rl = html ? parseRiotlist(html) : [];
  rl.origin = 'riotlist';
  return rl;
}

// Manual check (Run > testFoopee): runs the full multi-page fetch, logs page/event
// counts and date span, samples, and raw markup for any line whose details look cut
// off (unbalanced "("), so parser gaps can be told apart from gaps in the source.
function testFoopee() {
  var ev = fetchFoopee();
  if (!ev.length) {
    var idx = fetchUrl(FOOPEE_BASE), p0 = fetchUrl(FOOPEE_BASE + 'by-date.0.html');
    Logger.log('testFoopee: 0 events. index head: ' + idx.substring(0, 1200));
    var at = Math.max(0, p0.search(/<li\b/i));
    Logger.log('page0 raw sample: ' + p0.substring(at, at + 2500));
    return;
  }
  var dates = ev.map(function(e) { return e.date; }).sort();
  Logger.log('testFoopee: ' + ev.length + ' events, ' + dates[0] + ' .. ' + dates[dates.length - 1]);
  ev.slice(0, 3).forEach(function(e) { Logger.log(JSON.stringify(e)); });
  var cut = ev.filter(function(e) { return (e.meta.match(/\(/g) || []).length > (e.meta.match(/\)/g) || []).length; });
  Logger.log('testFoopee: ' + cut.length + ' events with unbalanced "(" in meta');
  if (cut.length) {
    var p0raw = fetchUrl(FOOPEE_BASE + 'by-date.0.html'), i = p0raw.indexOf(cut[0].bands[0]);
    if (i < 0) i = p0raw.indexOf(cut[0].venue);
    Logger.log('first: ' + JSON.stringify(cut[0]));
    if (i >= 0) Logger.log('raw around it (page 0): ' + p0raw.substring(Math.max(0, i - 200), i + 900));
  }
}

// parseRiotlistDate: expects "D Mon YYYY" format e.g. "17 May 2026"
// Also used by parseParamount for "Month D, YYYY" format.
function parseRiotlistDate(text) {
  const M = { jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12 };
  const m = text.match(/\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s*(\d{4})/i);
  if (!m) return null;
  const mo = M[m[2].toLowerCase().substring(0, 3)];
  return mo ? m[3] + '-' + pad2(mo) + '-' + pad2(parseInt(m[1], 10)) : null;
}

// riotlist.com/sf now merges several upstream feeds into one page and emits
// overlapping <ul class="show"> blocks for the same show:
//   (a) Koepke list   — full bill, "7pm/8pm · All ages", maps q="Castro, San Francisco"
//   (b) venue sites   — headliner only or "A ~ B ~ C", "8:00 PM", maps q has full address
//   (c) per-artist    — ONE block per act, 24h time + genre word, maps q ends ", <City>, CA"
//                       (city is frequently wrong — UC Theatre/Arlene Francis tagged SF)
// consolidateRiotlist() collapses these to one event per show before merge.
var RL_FOLD_MAX_GAP_MINS = 180;
 
function rlClusterKey(name) {
  var s = venueSlug(name || '').replace(/^the-/, '').replace(/theater/g, 'theatre');
  return (ALIAS_LOOKUP && ALIAS_LOOKUP[s]) || s;
}
 
// v2.27: '&' == 'and' (The List spells the same act both ways: "Union Jack & / And The Rippers").
function rlBandKey(b) { return artistCacheKey(String(b || '').replace(/\s*&\s*/g, ' and ')).replace(/[^a-z0-9]/g, ''); }
 
function rlBandMatch(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  var shortK = a.length <= b.length ? a : b, longK = a.length <= b.length ? b : a;
  if (shortK.length >= 4 && longK.indexOf(shortK) !== -1) return true;   // "dyingfetusandsanguisugabogg" ⊃ "dyingfetus"
  return shortK.length >= 5 && mbEditDistance1(a, b);                      // Morrhy/Morphy
}
 
function rlIsPerArtistFeed(ev) {
  var q = '';
  try { q = decodeURIComponent((String(ev.maps_url || '').match(/[?&]q=([^&]*)/) || [])[1] || ''); } catch (e) {}
  return /,\s*CA\s*$/i.test(q) && !/\d{5}/.test(q);
}
 
function rlTimeToMins(t) {
  var m = String(t || '').toLowerCase().match(/^(\d{1,2})(?::(\d{2}))?(am|pm)$/);
  if (!m) return null;
  var h = parseInt(m[1], 10) % 12 + (m[3] === 'pm' ? 12 : 0);
  return h * 60 + (m[2] ? parseInt(m[2], 10) : 0);
}
 
function rlRichness(ev, perArtist) {
  return (perArtist ? 0 : 100) + (ev.bands || []).length * 2 +
         (/\$|all ages|\d+\+/i.test(ev.meta || '') ? 1 : 0);
}
 
function rlSeed(ev) {
  var perArtist = rlIsPerArtistFeed(ev);
  var s = { date: ev.date, venue: ev.venue, maps_url: ev.maps_url, _city: ev._city, meta: ev.meta,
            bands: [], _keys: [], _perArtist: perArtist,
            _mins: rlTimeToMins(parseRlTimes(ev.meta || '').t),
            _rich: rlRichness(ev, perArtist), _n: 1 };
  rlAddBands(s, ev.bands || []);
  return s;
}
 
function rlAddBands(show, bands) {
  bands.forEach(function(b) {
    var k = rlBandKey(b);
    if (!k) return;
    if (show._keys.some(function(x) { return rlBandMatch(x, k); })) return;
    show.bands.push(b); show._keys.push(k);
  });
}
 
// Merge src (a raw event or another seed) into target. Richer side supplies
// venue/meta/maps and leads the band order.
function rlAbsorb(target, src) {
  var s = src._keys ? src : rlSeed(src);
  if (s._rich > target._rich) {
    var oldBands = target.bands.slice();
    target.venue = s.venue; target.maps_url = s.maps_url; target._city = s._city; target.meta = s.meta;
    target._mins = s._mins; target._rich = s._rich;
    target.bands = []; target._keys = [];
    rlAddBands(target, s.bands);
    rlAddBands(target, oldBands);
  } else {
    rlAddBands(target, s.bands);
    if (target._mins === null && s._mins !== null) target._mins = s._mins;
  }
  target._perArtist = target._perArtist && s._perArtist;
  target._n += s._n || 1;
}
 
function rlWithinGap(a, b) {
  if (a._mins === null || b._mins === null) return true;
  return Math.abs(a._mins - b._mins) <= RL_FOLD_MAX_GAP_MINS;
}
 
function consolidateRiotlist(rlRaw) {
  var clusters = {}, order = [];
  (rlRaw || []).forEach(function(ev) {
    var k = ev.date + '|' + rlClusterKey(ev.venue);
    if (!clusters[k]) { clusters[k] = []; order.push(k); }
    clusters[k].push(ev);
  });
 
  var out = [], overlapMerges = 0, folds = 0;
  order.forEach(function(k) {
    var group = clusters[k];
    if (group.length === 1) { out.push(group[0]); return; }
 
    // Pass 1 — entries sharing any act are the same show.
    var shows = [];
    group.forEach(function(ev) {
      var keys = (ev.bands || []).map(rlBandKey).filter(Boolean);
      var hit = null;
      for (var i = 0; i < shows.length && !hit; i++) {
        if (keys.some(function(a) { return shows[i]._keys.some(function(b) { return rlBandMatch(a, b); }); }))
          hit = shows[i];
      }
      if (hit) { rlAbsorb(hit, ev); overlapMerges++; }
      else shows.push(rlSeed(ev));
    });
 
    // Pass 2 — leftover per-artist-feed shows are support acts: fold them into
    // the nearest-in-time non-per-artist show at the same venue/date.
    var anchors = shows.filter(function(s) { return !s._perArtist; });
    var orphans = shows.filter(function(s) { return s._perArtist; });
    var kept = anchors.slice();
    if (anchors.length) {
      orphans.forEach(function(o) {
        var best = null, bestGap = Infinity;
        anchors.forEach(function(a) {
          if (!rlWithinGap(a, o)) return;
          var gap = (a._mins === null || o._mins === null) ? 0 : Math.abs(a._mins - o._mins);
          if (gap < bestGap) { best = a; bestGap = gap; }
        });
        if (best) { rlAbsorb(best, o); folds++; } else kept.push(o);
      });
    } else if (orphans.length > 1) {
      // All per-artist entries — merge into one bill. Latest set = headliner first;
      // earliest set supplies the start time.
      var sorted = orphans.slice().sort(function(a, b) { return (b._mins || 0) - (a._mins || 0); });
      var earliest = sorted[sorted.length - 1];
      var bill = sorted[0], rest = [];
      sorted.slice(1).forEach(function(o) {
        if (rlWithinGap(bill, o)) { rlAbsorb(bill, o); folds++; } else rest.push(o);
      });
      if (earliest !== bill && rest.indexOf(earliest) === -1) bill.meta = earliest.meta;
      kept = [bill].concat(rest);
    } else {
      kept = orphans;
    }
 
    kept.forEach(function(s) {
      out.push({ date: s.date, venue: s.venue, maps_url: s.maps_url, _city: s._city, meta: s.meta, bands: s.bands });
    });
  });
 
  Logger.log('consolidateRiotlist: ' + (rlRaw || []).length + ' → ' + out.length +
             ' (' + overlapMerges + ' overlap merges, ' + folds + ' per-artist folds)');
  return out;
}

// ─── 19hz parser (v2.22 — restored from v2.20) ───────────────────────────────
// Improvements vs old v2.21 version:
//   - Header/th row filtering
//   - Link from cells[5] (explicit ticket column) with fallback
//   - normalizeTime() handles ranges + meridiem inference
//   - parse19hzRecurring passes full HTML, not per-row strings
function parse19hz(html) {
  const events = [];
  (html.match(/<tr[^>]*>([\s\S]*?)<\/tr>/gi) || []).forEach(function(row) {
    if (/class="[^"]*header[^"]*"/i.test(row) || /<th[\s>]/i.test(row)) return;
    const tdRaw = [], tdStripped = [], cp = /<td[^>]*>([\s\S]*?)<\/td>/gi;
    let cm;
    while ((cm = cp.exec(row)) !== null) {
      tdRaw.push(cm[1]);
      tdStripped.push(stripHtml(cm[1]).replace(/\s+/g, ' ').trim());
    }
    if (tdStripped.length < 2) return;
    const dateCell = tdStripped[0] || '', date = parseHzDate(dateCell);
    if (!date) return;
    var timeStart = '', timeEnd = '';
    var timeRangeM = dateCell.match(/\(\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*[-–]\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm))\s*\)/i);
    if (timeRangeM) {
      timeStart = normalizeTime(timeRangeM[1].trim(), timeRangeM[2].trim());
      timeEnd   = normalizeTime(timeRangeM[2].trim(), '');
    } else {
      var singleM = dateCell.match(/\(\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm))\s*\)/i);
      if (singleM) timeStart = normalizeTime(singleM[1].trim(), '');
    }
    if (!tdStripped[1]) return;
    var linkUrl = '', linkLabel = '';
    if (tdRaw[5]) {
      var linkM = tdRaw[5].match(/<a[^>]+href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
      if (linkM) { linkUrl = linkM[1].trim(); linkLabel = stripHtml(linkM[2]).trim(); }
    }
    if (!linkUrl) {
      var rowLinkM = row.match(/href=["'](https?:\/\/[^"']+)["']/i);
      if (rowLinkM) linkUrl = rowLinkM[1].trim();
    }
    events.push({ date: date, title: tdStripped[1], venue: tdStripped[2] || '',
      area: tdStripped[3] || '', genres: tdStripped[4] || '', promoter: tdStripped[4] || '',
      lk: linkUrl, lk_label: linkLabel, time_start: timeStart, time_end: timeEnd });
  });
  var recurring = parse19hzRecurring(html);
  return { oneOff: events, recurring: recurring };
}

function normalizeTime(t, endT) {
  if (!t) return '';
  var tl = t.toLowerCase().trim();
  var m = tl.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/);
  if (m) return m[1] + ':' + (m[2] || '00') + m[3];
  var numOnly = tl.match(/^(\d{1,2})(?::(\d{2}))?$/);
  if (numOnly && endT) {
    var endM = endT.toLowerCase().match(/(am|pm)/);
    if (endM) {
      var h = parseInt(numOnly[1]), endH = parseInt(endT);
      var meridiem = (endM[1] === 'am' && h > endH) ? 'pm' : endM[1];
      return numOnly[1] + ':' + (numOnly[2] || '00') + meridiem;
    }
  }
  return tl;
}

// parse19hzRecurring: takes full HTML, scans for recurring rows independently.
// Produces _recurPattern:{dow,ordinal} + stable _recurKey for updateRecurringStore.
function parse19hzRecurring(html) {
  const recurring = [];
  const DOW_MAP = { sunday:0,monday:1,tuesday:2,wednesday:3,thursday:4,friday:5,saturday:6 };
  const ORDINALS = { first:1,'1st':1,second:2,'2nd':2,third:3,'3rd':3,fourth:4,'4th':4,last:-1 };
  (html.match(/<tr[^>]*>([\s\S]*?)<\/tr>/gi) || []).forEach(function(row) {
    if (/class="[^"]*header[^"]*"/i.test(row) || /<th[\s>]/i.test(row)) return;
    const tdRaw = [], tdStripped = [], cp = /<td[^>]*>([\s\S]*?)<\/td>/gi;
    let cm;
    while ((cm = cp.exec(row)) !== null) {
      tdRaw.push(cm[1]);
      tdStripped.push(stripHtml(cm[1]).replace(/\s+/g, ' ').trim());
    }
    if (!tdStripped[0] || !tdStripped[1]) return;
    const dateCell = tdStripped[0], dl = dateCell.toLowerCase().trim();
    var dowM = dl.match(/\b(?:every\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b/);
    if (!dowM) return;
    var dow = DOW_MAP[dowM[1]];
    var ordM = dl.match(/\b(first|second|third|fourth|last|1st|2nd|3rd|4th)\b/);
    var ordinal = ordM ? (ORDINALS[ordM[1]] || null) : null;
    var timeStart = '', timeEnd = '';
    var trM = dateCell.match(/\(\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*[-–]\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm))\s*\)/i);
    if (trM) {
      timeStart = normalizeTime(trM[1].trim(), trM[2].trim());
      timeEnd   = normalizeTime(trM[2].trim(), '');
    } else {
      var stM = dateCell.match(/\(\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm))\s*\)/i);
      if (stM) timeStart = normalizeTime(stM[1].trim(), '');
    }
    var linkUrl = '', linkLabel = '';
    if (tdRaw[5]) {
      var lM = tdRaw[5].match(/<a[^>]+href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
      if (lM) { linkUrl = lM[1].trim(); linkLabel = stripHtml(lM[2]).trim(); }
    }
    if (!linkUrl) {
      var rlM = row.match(/href=["'](https?:\/\/[^"']+)["']/i);
      if (rlM) linkUrl = rlM[1].trim();
    }
    var parsed = parse19hzTitle(tdStripped[1]);
    var recurKey = 'recur-' + ['sun','mon','tue','wed','thu','fri','sat'][dow] +
                   (ordinal ? '-' + ordinal : '') + '-' +
                   venueSlug(parsed.venue || tdStripped[2] || '') + '-' +
                   slug(tdStripped[1]).substring(0, 25);
    recurring.push({
      _recurKey:     recurKey,
      _recurPattern: { dow: dow, ordinal: ordinal },
      title:      tdStripped[1],
      venue:      parsed.venue || tdStripped[2] || '',
      area:       tdStripped[3] || '',
      promoter:   tdStripped[4] || '',
      lk:         linkUrl,
      lk_label:   linkLabel,
      time_start: timeStart,
      time_end:   timeEnd,
      _parsed:    parsed,
    });
  });
  return recurring;
}

// ─── Recurring store (v2.22) ──────────────────────────────────────────────────
const RECURRING_RETIRE_DAYS = 21;

function loadRecurring(){const text=readJsonFile(RECURRING_DOC_NAME);if(!text)return{events:{}};try{return JSON.parse(text);}catch(e){return{events:{}};}}
function saveRecurring(store){writeJsonFile(RECURRING_DOC_NAME,JSON.stringify(store));}

// updateRecurringStore: handles new _recurKey/_recurPattern format + old freq/dow format
function updateRecurringStore(store, fresh, today) {
  if (!store.events) store.events = {};
  fresh.forEach(function(rec) {
    var key = rec._recurKey || (rec.freq + '|' + rec.dow + '|' + slug(rec.title).substring(0, 40));
    var pattern  = rec._recurPattern || null;
    var timeStart = rec.time_start || rec.time || '';
    var timeEnd   = rec.time_end   || '';
    if (!store.events[key]) {
      store.events[key] = {
        first_seen:    today,
        last_seen:     today,
        _recurPattern: pattern,
        freq:      rec.freq     || '',
        dow:       rec.dow      || '',
        time:      timeStart,
        time_start:timeStart,
        time_end:  timeEnd,
        title:     rec.title    || '',
        area:      rec.area     || '',
        price:     rec.price    || '',
        age:       rec.age      || '',
        lk:        rec.lk       || '',
        lk_label:  rec.lk_label || '',
        promoter:  rec.promoter || rec.area || '',
      };
    } else {
      store.events[key].last_seen   = today;
      store.events[key].time        = timeStart;
      store.events[key].time_start  = timeStart;
      store.events[key].time_end    = timeEnd;
      if (pattern) store.events[key]._recurPattern = pattern;
    }
  });
  var retireThreshold = offsetDate(-RECURRING_RETIRE_DAYS);
  Object.keys(store.events).forEach(function(k) {
    if (store.events[k].last_seen < retireThreshold) delete store.events[k];
  });
}

// expandRecurring: handles both new _recurPattern and old freq+dow string formats
function expandRecurring(store, today) {
  var out = [];
  if (!store.events) return out;
  var dowNameMap = { sunday:0,monday:1,tuesday:2,wednesday:3,thursday:4,friday:5,saturday:6 };
  var todayDate = new Date(today + 'T00:00:00');
  Object.keys(store.events).forEach(function(k) {
    var rec = store.events[k];
    var targetDow, ordinal;
    if (rec._recurPattern) {
      targetDow = rec._recurPattern.dow;
      ordinal   = rec._recurPattern.ordinal;
    } else {
      if (rec.dow === undefined || dowNameMap[rec.dow] === undefined) return;
      targetDow = dowNameMap[rec.dow];
      var freqOrdMap = { every:null,weekly:null,monthly:1,first:1,second:2,third:3,fourth:4,last:-1 };
      ordinal = (rec.freq in freqOrdMap) ? freqOrdMap[rec.freq] : null;
    }
    if (targetDow === undefined || targetDow === null) return;
    for (var w = 0; w < RECURRING_WEEKS_AHEAD; w++) {
      for (var d = 0; d < 7; d++) {
        var check = new Date(todayDate);
        check.setDate(check.getDate() + w * 7 + d);
        if (check.getDay() !== targetDow) continue;
        var mm  = String(check.getMonth() + 1).padStart(2, '0');
        var dd  = String(check.getDate()).padStart(2, '0');
        var iso = check.getFullYear() + '-' + mm + '-' + dd;
        if (iso < today) continue;
        if (ordinal !== null && ordinal !== undefined) {
          var weekOfMonth = Math.ceil(check.getDate() / 7);
          var lastDay     = new Date(check.getFullYear(), check.getMonth() + 1, 0).getDate();
          var isLast      = (lastDay - check.getDate()) < 7;
          if (ordinal === -1 && !isLast)           continue;
          if (ordinal ===  1 && weekOfMonth !== 1) continue;
          if (ordinal ===  2 && weekOfMonth !== 2) continue;
          if (ordinal ===  3 && weekOfMonth !== 3) continue;
          if (ordinal ===  4 && weekOfMonth !== 4) continue;
        }
        out.push({
          date:       iso,
          title:      rec.title      || '',
          area:       rec.area       || '',
          price:      rec.price      || '',
          age:        rec.age        || '',
          lk:         rec.lk         || '',
          lk_label:   rec.lk_label   || '',
          time_start: rec.time_start || rec.time || '',
          time_end:   rec.time_end   || '',
          promoter:   rec.promoter   || rec.area || '',
          _recurring: true,
        });
        break;
      }
    }
  });
  return out;
}

function parseHzDate(s){if(!s)return'';try{var clean=s.replace(/(\d+)(?:st|nd|rd|th)/gi,'$1').trim();var year=new Date().getFullYear(),m=clean.match(/(\w+)\s+(\d+)/);if(!m)return'';var monthStr=m[1],day=parseInt(m[2],10);var d=new Date(monthStr+' '+day+' '+year);if(isNaN(d.getTime()))return'';if(d<new Date()&&Math.abs(d.getMonth()-new Date().getMonth())>6){year++;d=new Date(monthStr+' '+day+' '+year);}var mm=String(d.getMonth()+1).padStart(2,'0'),dd=String(d.getDate()).padStart(2,'0');return d.getFullYear()+'-'+mm+'-'+dd;}catch(e){return'';}}

// ─── Metadata I/O ─────────────────────────────────────────────────────────────
// Uses writeDoc/DocumentApp (not writeJsonFile/setContent) to avoid the
// ~10MB setContent() size limit. Meta accumulates da/dm/fp per event across
// every build; without pruning it grows unboundedly.
const META_PRUNE_DAYS = 60; // drop entries not seen in this many days

function loadMeta() {
  const text = readJsonFile(META_DOC_NAME);
  if (!text) return { events: {} };
  try {
    var data = JSON.parse(text.replace(/[\r\n]/g, ''));
    if (!data.events) data.events = {};
    return data;
  } catch(e) {
    Logger.log('loadMeta parse error: ' + e);
    return { events: {} };
  }
}

function pruneAndSaveMeta(meta) {
  var cutoff = offsetDate(-META_PRUNE_DAYS);
  var before = Object.keys(meta.events).length, pruned = 0;
  Object.keys(meta.events).forEach(function(k) {
    var entry = meta.events[k];
    var lastSeen = entry.ls || entry.dm || entry.da || '2000-01-01';
    if (lastSeen < cutoff) { delete meta.events[k]; pruned++; }
  });
  Logger.log('pruneAndSaveMeta: ' + before + ' → ' + Object.keys(meta.events).length +
             ' entries (' + pruned + ' pruned older than ' + cutoff + ')');
  _trashGoogleDocIfExists(META_DOC_NAME);   // one-time migration; no-ops once plain-text file is in place
  writeJsonFile(META_DOC_NAME, JSON.stringify(meta));
}

// ─── Doc/file I/O ─────────────────────────────────────────────────────────────
function writeDoc(name, text) {
  const folder = DriveApp.getFolderById(FOLDER_ID);
  const iter = folder.getFilesByName(name);
  var doc;
  if (iter.hasNext()) {
    var existingFile = iter.next();
    if (existingFile.getMimeType() !== MimeType.GOOGLE_DOCS) {
      // Plain-text (or other non-Doc) file — written by an older writeJsonFile()
      // call. Trash it and fall through to recreate as a Google Doc.
      Logger.log('writeDoc: "' + name + '" MIME=' + existingFile.getMimeType() +
                 ' is not a Google Doc — trashing and recreating');
      existingFile.setTrashed(true);
      // doc stays undefined → falls through to create block below
    } else {
      try {
        doc = DocumentApp.openById(existingFile.getId());
      } catch(e) {
        Logger.log('writeDoc: openById failed for "' + name + '": ' + e +
                   ' — trashing and recreating');
        existingFile.setTrashed(true);
        // doc stays undefined → falls through to create block below
      }
    }
  }
  if (!doc) {
    doc = DocumentApp.create(name);
    var newFile = DriveApp.getFileById(doc.getId());
    folder.addFile(newFile);
    try { DriveApp.getRootFolder().removeFile(newFile); } catch(e) {}
  }
  doc.getBody().setText(text);
  doc.saveAndClose();
}

// Trash any Google Doc stored under `name` so writeJsonFile() can own the file.
// readJsonFile() handles both MIME types, so no read-side changes needed.
// Safe to call every build — no-ops when no Google Doc exists under that name.
function _trashGoogleDocIfExists(name) {
  var folder = DriveApp.getFolderById(FOLDER_ID);
  var iter = folder.getFilesByName(name);
  while (iter.hasNext()) {
    var file = iter.next();
    if (file.getMimeType() === MimeType.GOOGLE_DOCS) {
      Logger.log('_trashGoogleDocIfExists: trashing Google Doc "' + name + '" (id=' + file.getId() + ')');
      file.setTrashed(true);
    }
  }
}

function writeJsonFile(name,text){
  const folder=DriveApp.getFolderById(FOLDER_ID);const iter=folder.getFilesByName(name);var file;
  if(iter.hasNext()){file=iter.next();file.setContent(text);}
  else{file=folder.createFile(name,text,MimeType.PLAIN_TEXT);}
}

function readJsonFile(name){
  const folder=DriveApp.getFolderById(FOLDER_ID);const iter=folder.getFilesByName(name);
  if(!iter.hasNext())return'';
  var file=iter.next(),mime=file.getMimeType();
  if(mime===MimeType.GOOGLE_DOCS){
    try{var doc=DocumentApp.openById(file.getId());var text=doc.getBody().getText();return text.replace(/[\r\n]/g,'');}catch(e){return'';}
  }
  try{return file.getBlob().getDataAsString();}catch(e){return'';}
}

// ─── fetchUrl (v2.22) — upgraded User-Agent, body snippet on non-200 ──────────
function fetchUrl(url) {
  try {
    var resp = UrlFetchApp.fetch(url, {
      muteHttpExceptions: true,
      followRedirects: true,
      validateHttpsCertificates: false,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.5',
      }
    });
    var code = resp.getResponseCode();
    if (code !== 200) {
      var body = resp.getContentText();
      // v2.26: name a Cloudflare managed challenge explicitly. Apps Script cannot run
      // the challenge JS, so retrying or changing headers will not get past it; the
      // fix is a feed or allowlist from the site owner, or another source.
      if (isCloudflareChallenge_(resp.getAllHeaders(), body)) {
        Logger.log('fetchUrl HTTP ' + code + ': ' + url + ' | Cloudflare challenge (bot protection); not retryable from Apps Script');
        return '';
      }
      var snippet = body.substring(0, 200).replace(/\s+/g, ' ');
      Logger.log('fetchUrl HTTP ' + code + ': ' + url + ' | body: ' + snippet);
      return '';
    }
    return resp.getContentText();
  } catch(e) {
    Logger.log('fetchUrl error: ' + e + ' url: ' + url);
    return '';
  }
}

function isCloudflareChallenge_(headers, body) {
  var h = headers || {};
  var mitigated = h['cf-mitigated'] || h['Cf-Mitigated'] || '';
  if (/challenge/i.test(String(mitigated))) return true;
  return /<title>\s*Just a moment\.\.\.\s*<\/title>|challenge-platform|cf_chl_/i.test(String(body || '').substring(0, 5000));
}

// ─── probeListSources (v2.26, diagnostic) ────────────────────────────────────
// Run by hand from the editor (Run > probeListSources) and read the log. It fetches
// each candidate for the riotlist / "The List" data once with the build's normal
// headers and once with an honest bot User-Agent, and reports status, size, content
// type, whether Cloudflare challenged it, and the page title. Read-only: it writes
// nothing and is not called by buildBayShows().
var LIST_SOURCE_CANDIDATES = [
  'https://riotlist.com/sf/',
  'https://riotlist.com/',
  'https://riotlist.com/robots.txt',
  'https://riotlist.com/sf/feed',
  'https://riotlist.com/sf/rss',
  'https://riotlist.com/sf.ics',
  'https://riotlist.com/sf.json',
  'https://jon.luini.com/list',
  'https://jon.luini.com/list/',
  'http://www.foopee.com/punk/the-list/',
];
function probeListSources() {
  var uas = {
    browser: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    bot: 'BayShowsBuilder/2.26 (+https://github.com/helpmeimstuckinasimulation/bay-shows)',
  };
  LIST_SOURCE_CANDIDATES.forEach(function(url) {
    Object.keys(uas).forEach(function(k) {
      try {
        var r = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: false,
          headers: { 'User-Agent': uas[k], 'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' } });
        var h = r.getAllHeaders(), body = r.getContentText() || '';
        var title = (body.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
        Logger.log('probe ' + k + ' ' + r.getResponseCode() + ' ' + url +
          ' | ' + body.length + 'b | type=' + (h['Content-Type'] || h['content-type'] || '') +
          ' | location=' + (h['Location'] || h['location'] || '') +
          ' | cf=' + (isCloudflareChallenge_(h, body) ? 'CHALLENGE' : 'no') +
          ' | title=' + stripHtml(title).substring(0, 80) +
          ' | head=' + stripHtml(body.substring(0, 400)).substring(0, 120));
      } catch (e) {
        Logger.log('probe ' + k + ' ERROR ' + url + ' | ' + e);
      }
    });
  });
}

// ─── Utilities ────────────────────────────────────────────────────────────────
function stripHtml(s){if(!s)return'';return decodeHtml(String(s).replace(/<[^>]+>/g,'').replace(/\s+/g,' ').trim());}
function decodeHtml(s){if(!s)return'';return String(s).replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&apos;/g,"'").replace(/&nbsp;/g,' ').replace(/&#(\d+);/g,function(_,n){return String.fromCharCode(parseInt(n,10));}).replace(/&#x([0-9a-f]+);/gi,function(_,h){return String.fromCharCode(parseInt(h,16));});}

var VENUE_ALIASES={
  'great american music hall':'great american music hall','gamh':'great american music hall',
  'rickshaw stop':'rickshaw stop','rickshaw':'rickshaw stop',
  'the chapel':'the chapel','chapel sf':'the chapel','chapel':'the chapel',
  'fillmore':'fillmore','the fillmore':'fillmore',
  'fox theater':'fox theater','fox theatre':'fox theater','fox':'fox theater',
  'uc theatre':'uc theatre','uc theater':'uc theatre',
  'the independent':'the independent','independent sf':'the independent',
  "yoshi's":"yoshi's",'yoshis':"yoshi's",
  '1015 folsom':'1015 folsom','1015':'1015 folsom',
  'hotel utah':'hotel utah','hotel utah saloon':'hotel utah','the hotel utah saloon':'hotel utah',
  'brick & mortar':'brick & mortar music hall','brick and mortar':'brick & mortar music hall',
  'brick & mortar music hall':'brick & mortar music hall','brick and mortar music hall':'brick & mortar music hall',
  'public works':'public works',
  '924 gilman':'924 gilman street','gilman':'924 gilman street',
  'arena': 'oakland arena',
  'oakland arena': 'oakland arena',
  // Civic Auditorium / Bill Graham
  'civic auditorium': 'bill graham civic auditorium',
  // Chase Center / Warriors
  'warriors stadium': 'chase center',
  'warriors stadiom': 'chase center',  // riotlist typo
  // Concord Pavilion
  'pavilion': 'concord pavilion',
  // Shoreline
  'shoreline ampheater': 'shoreline amphitheater',  // riotlist typo
  // SAP Center / Shark Tank
  'shark tank': 'sap center',
  // Audio
  'audio':    'audio sf',
  'audio sf': 'audio sf',
  'audio nightclub' : 'audio sf',
  // Independent
  'the independent':   'the independent',
  'independent':       'the independent',
  'independent sf':    'the independent',
  // Great Northern
  'great northern':     'the great northern',
  'the great northern': 'the great northern',
  // Phoenix Theater
  'phoenix theater':     'phoenix theater',
  'the phoenix theater': 'phoenix theater',
  'phoenix theatre':     'phoenix theater',  // EB/folkyeah variant
  // Paramount
  'paramount theater':  'paramount theatre',
  'paramount theatre':  'paramount theatre',
  // San Jose Civic
  'san jose civic':        'san jose civic center',
  'san jose civic center': 'san jose civic center',
  'the faight collective': 'the faight collective',
  'faight collective':     'the faight collective',
  'castro':             'castro theatre',
  'castro theater':     'castro theatre',
  'castro theatre':     'castro theatre',
  'the castro theatre': 'castro theatre',
  'the uc theatre':     'uc theatre',
};

var ALIAS_LOOKUP = null;
function venueSlug(name){
  if(!name)return'';
  if(!ALIAS_LOOKUP){ALIAS_LOOKUP={};Object.keys(VENUE_ALIASES).forEach(function(k){ALIAS_LOOKUP[slug(k)]=slug(VENUE_ALIASES[k]);});}
  var s=slug(name);return ALIAS_LOOKUP[s]||s;
}

function artistSlug(name){return slug(name).substring(0,20);}

function slug(s) {
  if (!s) return '';
  return String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function pad2(n){return n<10?'0'+n:''+n;}

function formatLocalDate(d){
  var year=d.getFullYear(),month=pad2(d.getMonth()+1),day=pad2(d.getDate());
  return year+'-'+month+'-'+day;
}

// v2.42: start of today in the script's zone (Pacific), as UTC ISO without ms,
// for the ticketing APIs' UTC range filters. They used to start at "now" (TM:
// a 7pm show dropped out of an 8pm build) or at UTC midnight (EB/SG: after
// 4-5pm Pacific that is already tomorrow, so today's afternoon shows dropped).
function apiWindowStartUtc_(now){
  var n=now||new Date();
  return new Date(n.getFullYear(),n.getMonth(),n.getDate()).toISOString().substring(0,19)+'Z';
}

// ─── Test helpers ─────────────────────────────────────────────────────────────
function testEbParseAndLookup(){var testOrg=EB_ORGANIZERS[0];var fakeEv={start:{local:'2026-06-01T21:00:00'},venue:{name:'Test Venue',address:{address_1:'123 Main',city:'San Francisco',region:'CA'}},name:{text:'SET: Hernan Cattaneo (Sudbeat) 360 Experience All Night Long'},ticket_classes:[],url:'https://eventbrite.com/test',is_sold_out:false};var parsed=ebParseEvent(fakeEv,testOrg,'organizer');Logger.log('SET test — bands: '+JSON.stringify(parsed?parsed.bands:null));var names=['Hernan Cattaneo (Sudbeat) 360 Experience All Night Long','JOHN DIGWEED (Bedrock) in SF','Bounce SF pres: Bárbara Lago','The Glitch Mob'];names.forEach(function(n){var normalized=normalizeArtistForLookup(n);Logger.log('normalize: "'+n+'" → "'+normalized+'"');});Logger.log('--- MB lookup test ---');['Hernan Cattaneo (Sudbeat) 360 Experience All Night Long','JOHN DIGWEED (Bedrock) in SF'].forEach(function(n){var result=mbLookupCompat_(n);Logger.log('"'+n+'" → '+(result?result.tags.map(function(t){return t.name;}).join(', '):'no result'));});}

function resetEbArtistCache(){var mbCache=loadMbCache();var ebSources={};EB_ORGANIZERS.forEach(function(o){ebSources[o.source]=true;});var ebEvents=fetchEventbrite();ebApplyDjFlags(ebEvents,mbCache);var venueRegistry=loadVenueRegistry(),overrides=loadOverrides(),taxonomy=loadTaxonomy(),meta=loadMeta();var appEvents=ebEvents.map(function(ev){return classifyEvent(ev,meta,mbCache,venueRegistry,overrides,taxonomy);});var reset=0;appEvents.forEach(function(ev){if(!ebSources[ev.s])return;(ev.a||[]).forEach(function(artist){if(!artist||!artist.trim())return;var key=artistCacheKey(artist),entry=mbCache[key];if(!entry||entry.manual)return;var hasContent=(entry.tags&&entry.tags.length>0)||(entry.links&&Object.keys(entry.links).length>0);if(!hasContent){entry.ts='2000-01-01';reset++;Logger.log('reset: "'+artist+'"');}});});saveMbCache(mbCache);Logger.log('resetEbArtistCache: backdated '+reset+' empty entries.');}

function testEnrichEbArtists(){var mbCache=loadMbCache();var ebEvents=fetchEventbrite();if(!ebEvents.length){Logger.log('testEnrichEbArtists: no EB events fetched');return;}ebApplyDjFlags(ebEvents,mbCache);var venueRegistry=loadVenueRegistry(),overrides=loadOverrides(),taxonomy=loadTaxonomy(),meta=loadMeta();var appEvents=ebEvents.map(function(ev){return classifyEvent(ev,meta,mbCache,venueRegistry,overrides,taxonomy);});Logger.log('--- PRE-ENRICHMENT ---');var checked=0;appEvents.forEach(function(ev){if(checked>=10)return;var key=artistCacheKey((ev.a||[])[0]||'');var entry=mbCache[key];Logger.log(ev.d+' | '+(ev.a||[]).join(', ')+' | cached: '+(entry?(entry.tags||[]).length+' tags':'NONE'));checked++;});enrichEbArtists(appEvents,mbCache);Logger.log('--- POST-ENRICHMENT ---');checked=0;appEvents.forEach(function(ev){if(checked>=10)return;var key=artistCacheKey((ev.a||[])[0]||'');var entry=mbCache[key];Logger.log(ev.d+' | '+(ev.a||[]).join(', ')+' | tags: '+(entry?(entry.tags||[]).map(function(t){return t.name;}).join(', '):'NONE')+' | links: '+(entry?Object.keys(entry.links||{}).join(', '):'none'));checked++;});saveMbCache(mbCache);Logger.log('testEnrichEbArtists: cache saved');}
