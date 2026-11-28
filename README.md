# Hallmark Holiday Movies (Stremio add-on)

A Stremio add-on with two rows:

- **Hallmark Holiday (this year)**: every Hallmark holiday premiere of the current season (Countdown to Christmas, Christmas in July, Hallmark+ and anything else TMDB lists). You can filter it by event.
- **Hallmark Holiday (2012 to last year)**: the back catalog, newest first, with a filter for each year.

## Install

In Stremio, open Add-ons, paste this into the search bar, and press Install:

```
https://guod5.github.io/hallmark-holiday-stremio/manifest.json
```

## How it stays up to date

GitHub Actions runs `build.js` twice a day. The script pulls Hallmark holiday movies from TMDB (Hallmark production companies, movies streaming on Hallmark+, Christmas and Hanukkah keywords), merges in the announced schedule from `data/seed-2026.json` and `data/extra-titles.json`, and publishes the result as static files on GitHub Pages. There's no server to keep running.

To rebuild right away, go to the Actions tab, pick "Build and publish add-on", and click "Run workflow".

## Each new year

Nothing to do. The top row always shows the current season, and the second row shows every year before it back to 2012. The switch happens on June 1, just before Christmas in July, so the top row is never empty. New movies appear as soon as TMDB lists them. To show a new season's announced movies before TMDB has them, add them to `data/extra-titles.json` with their premiere dates.

The workflow also keeps itself switched on, so GitHub's 60-day pause on idle repos doesn't stop the refreshes.

## Adding a missing movie

Add it to `data/extra-titles.json` with a title and a premiere date in `YYYY-MM-DD` format. The next build picks it up.

## Setup (already done)

1. A free TMDB key is saved as the repo secret `TMDB_API_KEY` (Settings > Secrets and variables > Actions).
2. Settings > Pages > Source is set to **GitHub Actions**.
