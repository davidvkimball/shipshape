# Shipshape

**Know if your release is ready before standup does.**

Shipshape is a Forge app for Jira with a Rovo agent. Pick a fix version and it reads the work in it: what is blocked, what high priority work is still open, which bugs are hanging around, which stories have no acceptance criteria, who owns nothing, what has gone stale, and whether the release date is realistic. You get a score out of 100, a plain verdict (Ship it, Almost, Hold), and the issue keys behind every warning. It also drafts release notes from the work that is actually done.

![Shipshape at a glance: a release that climbed from Hold to Ship it in a week, with blocked work, open bugs and release notes](docs/cover.png)

*Where a release can get to in a week. The fresh sample release starts at Hold, about 40, with the steps to Ship it listed under the verdict.*

**Demo video:** https://youtu.be/FPdusRmhz5M

**Install:** [installation link for your Atlassian site](https://developer.atlassian.com/console/install/4e6d5fbd-9dc5-4d84-ae79-6a2926ce5c9e?signature=AYABeKvu8%2F6OWHD3LJuP6NeXgkkAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBfIqWLjBHwk%2BCPZGulhoIswAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDDnikCw65UzudePhAgIBEIA71pOePa5IhLTNJ385ti%2BdGHSaNlwoVjZtXJcus9rw3N1GnSEFqQPMsCa5ZPkx0xNZkCOiQMPa1a0qQwoAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgEsEv2S%2FjOTwKZvphzmHRSDAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMwqSlvCJH4wmM90akAgEQgDudb%2FYJFHov%2B4KpNQsjRM5Gt5Bbsj0nAlFnOkOZnwvEXo%2B8W%2B0FhMoxCkQpsEkUxQRZGR8%2B4t33dvQevQAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAd%2BIcuGaFko7eTEM76rg51AAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAy0M9dOrXB3sgIBqiMCARCAOzfDpwfjgzs9AaKZX7nQ3H1Smji1ICkKM0QUTtPppoXY7ztxu6AVfPih6bj8QfjyyCpRejNfdTmM6NkDAgAAAAAMAAAQAAAAAAAAAAAAAAAAADfDo1L2ovMAStxxM9NP6Tz%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKjxDaFIH%2FP%2BLXVGwGKQDCMkKrzvY00jaFbMu7ynzn1mdHsaR2uSUVcEsFFdOWjWGL6m%2BTOahsitCw8w%2BY%2BHYOA6cg%3D&product=jira&product=confluence)

## For judges: try it in 5 minutes

1. **Install** with the installation link from the Devpost submission (https://developer.atlassian.com/console/install/4e6d5fbd-9dc5-4d84-ae79-6a2926ce5c9e?signature=AYABeKvu8%2F6OWHD3LJuP6NeXgkkAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBfIqWLjBHwk%2BCPZGulhoIswAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDDnikCw65UzudePhAgIBEIA71pOePa5IhLTNJ385ti%2BdGHSaNlwoVjZtXJcus9rw3N1GnSEFqQPMsCa5ZPkx0xNZkCOiQMPa1a0qQwoAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgEsEv2S%2FjOTwKZvphzmHRSDAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMwqSlvCJH4wmM90akAgEQgDudb%2FYJFHov%2B4KpNQsjRM5Gt5Bbsj0nAlFnOkOZnwvEXo%2B8W%2B0FhMoxCkQpsEkUxQRZGR8%2B4t33dvQevQAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAd%2BIcuGaFko7eTEM76rg51AAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAy0M9dOrXB3sgIBqiMCARCAOzfDpwfjgzs9AaKZX7nQ3H1Smji1ICkKM0QUTtPppoXY7ztxu6AVfPih6bj8QfjyyCpRejNfdTmM6NkDAgAAAAAMAAAQAAAAAAAAAAAAAAAAADfDo1L2ovMAStxxM9NP6Tz%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKjxDaFIH%2FP%2BLXVGwGKQDCMkKrzvY00jaFbMu7ynzn1mdHsaR2uSUVcEsFFdOWjWGL6m%2BTOahsitCw8w%2BY%2BHYOA6cg%3D&product=jira&product=confluence
) into Jira on your test site. For publishing release notes, also allow Confluence on the same site. Rovo must be on for the agent.
2. **Open a Jira software project** and choose **Apps > Shipshape** in the sidebar. In a project with no releases, click **Create a sample release** (project admins; under a minute; creates one release and 10 issues, deletes nothing). Team-managed projects need the Releases feature turned on first (Project settings > Features > Releases).
3. **Read the verdict:** score (a fresh sample scores about 40, Hold), Hold/Almost/Ship it, the headline, and the checks with linked issue keys. The **Release notes** tab shows the draft and can publish it to a Confluence space. The **History** tab shows the score by day (the first four days on a sample release are labelled sample data).
4. **Open the blocked issue** (the gift cards story). In the new issue view, click the **Release readiness** button under the issue title to open the panel: it says it is holding up the release, and why.
5. **In Rovo chat**, pick the Shipshape agent and ask "Is our next release ready to ship?", then "Write release notes for customers", then "Nudge the owners of whatever is blocking the release", then "What could we move to the next release to ship on time?" (it previews the issues to move and the score before and after; nothing moves unless you say yes). The sample creates only one release, so first add a later unreleased release (for example "2.5") in Releases: with no later release, approved moves take the issues out of this release with no new fix version, back to the backlog. The actions do not need a project key: they use the project you are in, or the one you last opened Shipshape in, and say which. Nudging shows every comment first and posts only after you say yes.

Optional: **Project settings > Shipshape** (admins) to change the rules; the score follows.

Why the app asks for `write:jira-work` and `manage:jira-project`: only to create the sample release, post the comments you approve, and move the issues you approve to another release. Everything runs as you, on Atlassian, with no outside servers, except the daily score snapshot, which runs as the app.

## What else it does

It tracks the score day by day, so you can see a release getting healthier, or not:

- **Since the last check:** which risks were cleared and which are new, compared with the last check of this release on an earlier day (at least 12 hours old), by anyone on the team. A re-check in the same sitting says what changed since your check a moment ago. "Since Dec 5: score up 12; cleared SHIP-7 (Owners); new SHIP-9 (Blocked work)."
- **At this pace:** when the score should cross the Ship it line, against the release date. "At this pace (about 4 points a day) the score reaches 85, the Ship it line, around Dec 19, 9 days after the release date (Dec 10)."

Open any issue and the Release readiness panel tells you if that issue is holding up its release, and why: what it is waiting on, or which issues it is blocking, with links both ways.

Ask the Shipshape agent in Rovo "Is our next release ready to ship?": its prompt asks for an answer under 120 words, with three next steps that name who should act. Ask "What is the fastest way to get to Ship it?" and it gets the checks to fix in order, the points each is worth, and the score you reach. Ask it to nudge the owners and it previews a comment for each issue holding the release back (each comment starts with an @mention of the assignee) and posts only after you say yes.

## What a judge sees on the sample release

The same code, run offline with `pnpm demo` (`pnpm demo --github` adds a made-up pull request map, as if GitHub were connected). On a real site the sample's issues are brand new, so Stale work passes and the score is about 40; with no code tool connected, Code merged shows as Skipped.

```text
2.4 Spring Menu: HOLD 38/100
Hold the release. 1 issue is still blocked by open work.
[FIX  ] Blocked work: 1 issue is still blocked by open work. (SHIP-6)
[FIX  ] High priority work still open: 2 high priority issues are not done yet. (SHIP-6, SHIP-7)
[WATCH] Schedule: Release date is in 3 days and only 70% of the work is done. (SHIP-6, SHIP-7, SHIP-8)
[WATCH] Owners: 1 open issue has nobody assigned. (SHIP-7)
[WATCH] Clear acceptance criteria: 1 story has no acceptance criteria, so testers have to guess. (SHIP-6)
...
[SKIP ] Code merged: Skipped: no pull request data came back from the Teamwork Graph. (...)
Fastest way to Almost: finish the blocking work (SHIP-7, +15), then fix high priority work still open (SHIP-6, SHIP-7, +20), reaching 73.
```

## Why

Every team has the same Thursday ritual: someone opens the release, scrolls, and asks "are we good?" The answer is buried in issue links, priorities and stale tickets. Shipshape reads that context for you and gives the team a shared, explainable answer, so you ship with confidence instead of crossed fingers.

## What it checks

| Check | Fails when |
|---|---|
| Blocked work | An open issue is blocked by another open issue (Jira "is blocked by" links) |
| High priority work still open | Highest, High, Critical or Blocker issues are not done |
| Schedule | The release date has passed with open work, or is 3 days out and under 80% done |
| Code merged | Done issues whose linked pull requests are all still open or draft (Teamwork Graph; shown as Skipped, with what to connect, when no source code tool is linked) |
| Open bugs | Bugs tagged to the release are still open |
| Owners | Open issues have no assignee |
| Stale work | Open issues have not moved in 14 days |
| Clear acceptance criteria | Stories with no acceptance criteria: no "Acceptance criteria", "Definition of done" or Given/When/Then, no checklist of two or more items, and no "done when", "must" or "should" statement (length alone does not count) |
| Unfinished work | Work is still in To Do or In Progress |

Every check is a plain rule with the issue keys attached, so the score is never a black box. Project admins can tune the rules under Project settings > Shipshape: the stale threshold, which labels stay out of release notes, and whether to check acceptance criteria.

## Release notes

Done issues are grouped into New, Improved and Fixed. Ticket tags like `[WEB]` or `API:` and verbs like "Fix:" are cleaned up. Issues labelled `internal`, `chore`, `tech-debt` or `no-release-notes` (admins can change this list), and sub-tasks, are left out. The Rovo agent rewrites the draft for customers and keeps every issue key so the team can trace it. Say "publish it to ENG" and it creates the Confluence page, or type a space key on the Release notes tab and click Publish to Confluence. Markdown is escaped and converted to Confluence storage format, so nothing raw gets through.

## Built on Forge

![How Shipshape works: Jira context in, one tested TypeScript core, out to the project page, issue panel and Rovo agent](docs/how-it-works.png)

- `jira:projectPage` in UI Kit (`src/frontend/index.tsx`): verdict, fastest path, and when moving work out would give a better verdict, an "Or move work out" line naming the issues (read-only; the agent moves them after you approve)
- `jira:projectSettingsPage` in UI Kit (`src/frontend/settings.tsx`): per project rules, saved in Forge storage, editable only by project admins (checked on the server)
- `jira:issuePanel` in UI Kit (`src/frontend/issue.tsx`): on any issue, see the release verdict and whether this issue is holding it up
- `rovo:agent` (built to work from global Rovo chat too, not yet tried on a live site: with no project named it uses the project the user last opened, or the one with the most recent unreleased work, and says which) with five actions: Check release readiness, Draft release notes, Publish release notes to Confluence, Nudge the issues holding the release back (a Jira comment on each, previewed first and posted only after the user says yes), and Plan a scope cut (which open issues to move to the next release so this one ships: it re-scores the release without each candidate with the same scorer the page uses, keeps the cuts that help most, never proposes Highest or Critical work or a blocker whose dependent work stays, flags High priority cuts, and moves issues only after the user approves the preview)
- Jira and Confluence REST APIs through `@forge/api` as the signed in user, so everyone sees only what they already can (the daily snapshot is the one exception: it reads releases as the app and only stores a score). Scopes: `read:jira-work`, `write:jira-work` and `manage:jira-project` (only for the optional sample release button: issues, links and the release itself), `storage:app`, `read:space:confluence`, `write:page:confluence`
- Teamwork Graph (Preview) through `requestTeamworkGraph` and the curated `jiraWorkItemLinkedExternalPullRequests` query, batched with GraphQL aliases, scopes `read:graph:issue:jira` and `read:graph:pull-request:external`. If the graph returns nothing, the check is skipped instead of guessed.
- Forge key value storage keeps one score snapshot per release per day, so the page and the agent can show the trend ("Up 34 points since Dec 3")
- `scheduledTrigger` (daily): as the app, snapshots every unreleased release someone has checked, so the History tab fills in on days nobody opens it. It never replaces a person's check that day (the app cannot see pull requests, so its snapshots skip the Code merged check and are marked auto), and it stops tracking releases that shipped or were deleted
- No external egress and no outside servers: it runs entirely on Atlassian

## Develop

```sh
pnpm install
pnpm test        # unit tests, plus backend tests that run the real handlers against a fake Jira, Confluence and Teamwork Graph
pnpm typecheck
pnpm demo        # prints a full report for a sample release, no Jira needed
```

Deploy to your own developer site (for Codegeist, get a Rovo-enabled one with `forge site provision`):

```sh
forge register   # once, writes the app id into manifest.yml
forge deploy
forge install    # pick Jira and your site
```

Try it on an empty project: open Apps > Shipshape, and if the project has no releases, a project admin can click **Create a sample release**. It creates the release "2.4 Spring Menu" with 10 realistic issues (one blocker, a story with no acceptance criteria, an unowned task), as the signed in user, and never deletes anything. Clicking it again does not make a second copy. Seeding runs in short steps that fit Forge's resolver time limit, with progress kept in Forge storage, so if Jira is slow or a step fails, the card turns into **Finish the sample release** and picks up where it stopped.

Or seed from the command line with an API token (same code, `src/core/seed.ts`):

```sh
JIRA_SITE=https://your-site.atlassian.net JIRA_EMAIL=you@example.com \
JIRA_API_TOKEN=your-token JIRA_PROJECT=SHIP pnpm seed
```

## License

MIT
