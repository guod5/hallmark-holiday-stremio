# Hallmark Holiday Movies (Stremio add-on)

A Stremio add-on with two rows:

- **Hallmark Holiday 2026**: all 38 announced 2026 premieres (34 Countdown to Christmas + 4 Christmas in July), plus any other 2026 Hallmark holiday movie that TMDB lists. You can filter it by event.
- **Hallmark Holiday 2012-2025**: the back catalog, newest first, with a filter for each year.

## Install

Open this repo's GitHub Pages site, copy the link it shows, and paste it into the search bar on Stremio's Add-ons page. The link looks like this:

```
https://YOUR-USERNAME.github.io/hallmark-holiday-stremio/manifest.json
```

## How it stays up to date

GitHub Actions runs `build.js` twice a day. The script pulls Hallmark holiday movies from TMDB (Hallmark production companies, movies streaming on Hallmark+, Christmas and Hanukkah keywords), merges in the announced 2026 schedule from `data/seed-2026.json`, and publishes the result as static files on GitHub Pages. There's no server to keep running.

To rebuild right away, go to the Actions tab, pick "Build and publish add-on", and click "Run workflow".

## One-time setup

1. Get a free TMDB key: go to themoviedb.org, then Settings > API.
2. In this repo, go to Settings > Secrets and variables > Actions > New repository secret. Name it `TMDB_API_KEY` and paste your key as the value.
3. Under Settings > Pages, set Source to **GitHub Actions**.

## Adding a missing movie

Add it to `data/extra-titles.json` with a title and a premiere date in `YYYY-MM-DD` format. The next build picks it up.

## Next year

In `.github/workflows/build.yml`, add `NEW_YEAR: 2027` and `ARCHIVE_TO: 2026` under `env`. Then put the 2027 schedule in the seed file.

Note: GitHub pauses scheduled runs if a repo has no activity for 60 days. If that happens, click "Run workflow" or make any commit to turn them back on.
