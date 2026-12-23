# Good News Feed

A social feed that only shows good things happening in the world.

Live app: https://muse.ai/s/good-news-feed-2-nq6xwlxqxhzgzxh/j3ZekfeE3Jilz7H2gGGTlylPZRw7ExdxgPFt8tPhfoc

Built for [poidh Base Bounty 1627](https://poidh.xyz/base/bounty/1627).

## What it is

Good News Feed is a no-account-needed social feed of real, verifiable positive stories from Indonesia and across the world. It opens with 22 curated stories, each card carrying its source photograph, the publisher's name, and a link to the original source.

Stories are grouped by country of origin, with story circles per country and All, New, Indonesia, and World tabs. Visitors can search, like, comment, save stories to their own Liked and Saved pages, share a story, and switch the whole interface between English and Indonesian.

## Contributing a find

Visitors can post a good-news find of their own. The source link is mandatory: in the original hosted app, a checker bot reads the source page first, and the post can only appear when that page is itself good news. A rejected post shows a red explanation inside the form with the bot's reason. Accepted visitor posts join the circle and feed of their country of origin, and the counts on the page and the About page follow the real feed. On the public live copy linked above, the checker bot cannot run for visitors and visitor posts are stored separately from the original app.

## How content is obtained and refreshed

The curated set is a verified snapshot: every story was checked against its original publisher before inclusion. New content arrives through visitor contributions guarded by the source-link checker bot described above. Scheduled automatic discovery from publisher feeds is the documented next step and is not yet running live; this repository does not claim otherwise.

## Running it

The shared social features — visitor posts, likes, comments, photo storage, and the checker bot — run on a server with a database, so they need a running backend of that kind. This repository is the open source of the app for reading and study; a static file host alone cannot run the shared features, and the `@hatch/space-sdk` dependency in `package.json` points at a local file from the build environment rather than a public package.

## License

MIT
