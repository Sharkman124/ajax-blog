-- Ajax Starter Seed Data (idempotent: safe to re-run)

INSERT OR IGNORE INTO settings (key, value) VALUES ('siteName', 'Ajax');
INSERT OR IGNORE INTO settings (key, value) VALUES ('tagline', 'An open publication for essays, field notes, and independent voices.');
INSERT OR IGNORE INTO settings (key, value) VALUES ('authorName', 'Editorial Desk');
INSERT OR IGNORE INTO settings (key, value) VALUES ('authorRole', 'Ajax Editors');
INSERT OR IGNORE INTO settings (key, value) VALUES ('authorBio', 'Ajax is an open space where anyone can join for free, write in Markdown, and share stories with readers around the world.');
INSERT OR IGNORE INTO settings (key, value) VALUES ('aboutBody', 'Ajax was built for writing that deserves room to breathe. Anyone can create a free account and publish essays, notes, and ideas directly alongside other independent writers.

## Open to every writer

- **Join for free** — create an account in seconds and claim your personal author page.
- **Distraction-free publishing** — write in Markdown with a live preview, cover imagery, and drafts.
- **Real readership** — share links, collect responses, and keep your writing accessible through RSS.

## Community guidelines

Be thoughtful, credit your sources, and treat readers and fellow writers with respect.');
INSERT OR IGNORE INTO settings (key, value) VALUES ('footerNote', 'Written and published by independent voices on Ajax.');

INSERT OR IGNORE INTO posts (id, slug, title, subtitle, excerpt, category, tags_json, author_name, author_id, author_username, cover_image, cover_caption, content, status, featured, likes, read_time, created_at, updated_at, published_at) VALUES ('post-slow-software', 'on-writing-and-quiet-software', 'On Writing, Morning Light, and Quiet Software', 'Why the best tools for thought behave less like a cockpit and more like a sunlit table.', 'Most tools compete for attention before a single sentence is written. A case for building digital spaces that step back and let ideas hold the room.', 'Essays', '["Essays","Craft","Writing"]', 'Editorial Desk', NULL, 'editorial', '/images/hero-studio.jpg', 'A quiet desk needs very little: light, paper, and a place to begin.', 'There is a particular silence that belongs to the hour before notifications begin to arrive. The desk holds only what is needed: a notebook turned flat, a cup cooling slightly beside it, a strip of daylight moving steadily across the grain.

Software rarely respects that silence. Too many writing environments greet you with toolbars stacked like scaffolding, streaks nudging you to keep going, and assistant buttons hovering beside every half-formed clause.

## Designing for unhurried reading

When we set out to shape Ajax, the guiding question was simple: *what can we remove so that the words feel closer?* Good editorial design is mostly an exercise in subtraction.

> A page should invite the eye to settle, not ask it to scan for what is blinking next.

Three small decisions make an outsized difference on the screen:

1. **A generous measure.** Lines kept between 60 and 70 characters let the eye travel back to the left margin without losing its place.
2. **Honest contrast.** Warm paper tones and deep ink reduce glare during longer reading sessions, while a restrained dark surface works comfortably late at night.
3. **Clear hierarchy.** Titles carry weight and rhythm; metadata stays quiet and factual.

## Publishing without ceremony

The hardest part of running a personal publication is rarely the first essay—it is the friction around the twelfth. If posting a new piece requires editing configuration files, pushing a branch, or waiting through a long build, smaller ideas quietly go unpublished.

That is why the writer studio lives directly inside this site. Write in plain Markdown, preview it live, drop in a photograph, and press **Publish**. Whether a piece takes two hours or two paragraphs, it has a permanent home.

```markdown
# Start with one honest sentence

You can always tighten the structure after the idea is on the page.
```

Take a look around, read what catches your eye, and when you are ready, open **Write** to replace or add your own stories. Ajax is yours to fill.', 'published', 1, 42, 3, '2026-12-27T08:30:00.000Z', '2026-12-27T08:30:00.000Z', '2026-12-27T08:30:00.000Z');
INSERT OR IGNORE INTO comments (id, post_id, author, author_id, author_username, body, created_at) VALUES ('cmt-1', 'post-slow-software', 'Nadia H.', NULL, NULL, 'The warm paper palette and calm line width make this genuinely pleasant to read on both laptop and phone.', '2026-12-28T06:15:00.000Z');
INSERT OR IGNORE INTO posts (id, slug, title, subtitle, excerpt, category, tags_json, author_name, author_id, author_username, cover_image, cover_caption, content, status, featured, likes, read_time, created_at, updated_at, published_at) VALUES ('post-desert-geometry', 'geometry-of-open-horizons', 'The Geometry of Open Horizons', 'Field notes on wind-carved ridgelines, restraint in composition, and learning to leave empty space.', 'Standing on a dune ridge at dusk reminds you how much visual drama comes from just two elements: shadow and line.', 'Travel', '["Travel","Photography","Design"]', 'Editorial Desk', NULL, 'editorial', '/images/desert-light.jpg', 'Late afternoon shadows turn subtle ripples into crisp architectural lines.', 'Out in open desert country, the landscape strips photography down to grammar. Without buildings, signs, or crowded skylines, every frame depends on the slope of a ridge and the angle of the sun.

During the middle of the day the sand flattens into pale glare. Wait an hour before sunset, however, and every small crest casts a sharp edge separating warm ochre from cool shadow.

## Lessons from negative space

Beginners—in photography, layout, and prose alike—often treat empty space as an apology. We fill the corners because stillness feels risky.

- **Trust the horizon.** Place it intentionally low when the sky tells the story, or high when the foreground holds texture.
- **Watch one edge at a time.** A single crisp contour guides the viewer better than five competing details.
- **Wait for the shift.** Good light rarely lasts more than twenty minutes; neither does a clear opening paragraph.

> Restraint is not the absence of effort. It is deciding which single thing matters most and protecting it.

The next time a page, a photograph, or a draft feels restless, try cutting half of the surface detail and notice what finally becomes legible.', 'published', 0, 28, 2, '2026-12-22T15:10:00.000Z', '2026-12-22T15:10:00.000Z', '2026-12-22T15:10:00.000Z');
INSERT OR IGNORE INTO posts (id, slug, title, subtitle, excerpt, category, tags_json, author_name, author_id, author_username, cover_image, cover_caption, content, status, featured, likes, read_time, created_at, updated_at, published_at) VALUES ('post-print-revival', 'what-independent-journals-teach-the-web', 'What Independent Print Journals Still Teach the Web', 'Finite editions, tactile pacing, and the quiet pleasure of finishing something.', 'Small-run print magazines have survived every prediction of their demise by offering something infinite feeds cannot: a clear ending.', 'Culture', '["Culture","Design","Essays"]', 'Editorial Desk', NULL, 'editorial', '/images/print-journals.jpg', 'A finished issue carries a beginning, a middle, and a satisfying last page.', 'Pick up a well-made quarterly journal and notice what happens in the first ten seconds. You feel the weight of the cover stock. You glance at a contents page that fits on a single spread. Most importantly, you know how long the journey is.

The web gave every writer a printing press, which remains one of the great gifts of modern life. Along the way, though, we quietly traded *editions* for *streams*.

## The value of a clear finish line

When readers land on an article inside an endless feed, part of their attention is already bracing for the next scroll. When an article sits cleanly on its own page—surrounded by quiet margins and ending with a single gentle link to the next piece—people actually read to the final paragraph.

### Three habits borrowed from print

- **Write titles that inform, not shout.** Readers remember clarity far longer than urgency.
- **Pair imagery thoughtfully.** One considered photograph sets a mood more effectively than six decorative thumbnails.
- **Archive with care.** Good essays age slowly. Organizing them by honest topic makes a blog richer every year.

Publishing digitally does not mean discarding the craft of print; it means combining permanence with speed.', 'published', 0, 35, 2, '2026-12-16T10:00:00.000Z', '2026-12-16T10:00:00.000Z', '2026-12-16T10:00:00.000Z');
INSERT OR IGNORE INTO posts (id, slug, title, subtitle, excerpt, category, tags_json, author_name, author_id, author_username, cover_image, cover_caption, content, status, featured, likes, read_time, created_at, updated_at, published_at) VALUES ('post-coastal-notes', 'notes-from-a-foggy-coastline', 'Notes from a Foggy Coastline', 'On working through ambiguity when the far shore stays out of view.', 'When the fog sits low over the water, you stop looking at the horizon and start paying attention to the stones directly in front of you.', 'Reflections', '["Reflections","Writing"]', 'Editorial Desk', NULL, 'editorial', '/images/coastal-morning.jpg', 'First light softening the boundary between stone, tide, and fog.', 'Early morning mist changes the scale of a place. On clear days, the sea stretches all the way to a crisp blue line that lets you measure distance effortlessly. In fog, the world shrinks to the wet stones at your boots and the low rhythm of water moving between them.

Creative projects spend more time in that second weather than we usually admit.

## Walking without the full map

Whenever you start something new—a blog, a book, a piece of software—it is tempting to wait until the distant edge sharpens before taking the first step. Yet clarity rarely precedes motion.

Publish the small observation. Sketch the rough outline. Keep the notes that sound slightly unfinished.

1. Notice what holds your curiosity for more than a week.
2. Write about it as plainly as you would explain it to a friend over coffee.
3. Return six months later and follow the thread that still pulls.

The horizon always clears eventually. Until it does, the stones directly ahead are enough to walk on.', 'published', 0, 19, 2, '2026-12-09T07:45:00.000Z', '2026-12-09T07:45:00.000Z', '2026-12-09T07:45:00.000Z');
INSERT OR IGNORE INTO posts (id, slug, title, subtitle, excerpt, category, tags_json, author_name, author_id, author_username, cover_image, cover_caption, content, status, featured, likes, read_time, created_at, updated_at, published_at) VALUES ('post-draft-reading-list', 'winter-reading-list-draft', 'Winter Reading List: Books Worth Revisiting', 'A working draft of favorite essays, monographs, and field notebooks.', 'Collecting notes on five books that stayed open on my nightstand all season.', 'Culture', '["Culture","Books"]', 'Editorial Desk', NULL, 'editorial', '/images/print-journals.jpg', 'Draft note — swap cover or add book notes before publishing.', 'This is a sample **draft** post — only visible to you inside the Writer Studio until you click **Publish**.

- Book one: add your reflection here
- Book two: a quote worth keeping
- Book three: why it stayed with you

Feel free to edit, publish, or delete this draft whenever you like.', 'draft', 0, 0, 1, '2026-12-29T09:00:00.000Z', '2026-12-29T09:00:00.000Z', NULL);
