# AUGUST revival: launch checklist

Built on `revival/build` (phases 1 to 7). Nothing here has reached `main` or
production. Each box is a step for the owner, or a check to run on the preview.

## Before merging
- [ ] Walk the preview on a phone and a desktop, in dark and light.
- [ ] Open `/api/intel/options-ideas` on the preview. It should answer `ok` with
      rows, or `unavailable` with a cause. The free Cboe delayed chain was not
      reachable from the build machine, so this is its first real test.
- [ ] Open `/api/intel/moving` and `/api/ideas/record` on the preview.
- [ ] Open one `/ideas/<id>` page for a live call and paste its link somewhere
      that unfurls, to check the dark share card.
- [ ] Confirm a POST on the preview answers `503 preview_read_only` (writes are
      off on previews unless `PREVIEW_WRITES=1`).

## Settings only the owner can change (production env vars)
- [ ] `INGEST_CHANNELS`: optional. Unset reads Stocked Up (your pick). Set a
      comma list of channel IDs (UC…) to change it, or `off` to stop it.
- [ ] `TRANSCRIPT_PROVIDER_API_KEY`: the video intake needs it to read what a
      video says. Without it the intake skips with that reason.
- [ ] `AI_IDEAS_DAILY_BUDGET`: August's own drafts a day, default 3, max 10,
      `0` to stop them. Needs the Anthropic key.
- [ ] `INGEST_DAILY_BUDGET`: videos a day, default 3, max 10.
- [ ] `IDEA_EXPIRE_DAYS`: how long a call has before it is graded EXPIRED,
      default 30.
- [ ] `NEXT_PUBLIC_SITE_URL`: the public address, for share cards, the sitemap
      and robots. Without it the Vercel production domain is used.
- [ ] The new Anthropic key, if not set yet.

## Open decisions (defaults in place, all easy to undo)
- Auto-publish is off: new ideas land as drafts for approval in /admin.
- Options data is free and delayed (Cboe), labeled DELAYED. Flow is a volume
  proxy, labeled PROXY, not real options flow (that needs a paid source).
- News is the free CNBC feed only. CNBC Markets and Nasdaq feeds were skipped
  because the build machine could not reach them; they can be added later.
- Previews share the production Upstash database, so previews stay read-only.
  A separate preview database would let previews take writes safely.

## After merging
- [ ] Turn on Vercel Web Analytics if wanted (a project setting; not done here).
- [ ] Run Lighthouse (mobile) on the front page; the target is 90+ for
      performance and accessibility. It could not be measured from here.
- [ ] Submit `/sitemap.xml` in Google Search Console once the domain is final.
- [ ] Watch the first 22:10 UTC cron run: outcomes graded, intake log in /admin.

## Error budget
Every surface renders a named state on failure (L11): UNAVAILABLE with a cause,
never a blank card. A source that fails 3 days running is worth a look in the
runtime errors; a card that shows UNAVAILABLE on more than 1 load in 20 over a
week is a bug to fix before adding anything new.
