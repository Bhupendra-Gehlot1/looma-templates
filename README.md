# looma-templates

The durable **content repository** for [Looma](https://looma-cms.netlify.app/), a small Markdown CMS.
Pages are Markdown files edited in [Decap CMS](https://decapcms.org) and published through GitHub pull
requests. Git history here is Looma's audit trail: there is no database.

| Part               | Where                                                                                   |
| ------------------ | --------------------------------------------------------------------------------------- |
| Admin UI           | https://looma-cms.netlify.app/ — [`looma`](https://github.com/Bhupendra-Gehlot1/looma) |
| Backend            | https://looma-service.onrender.com/looma-service/health — [`looma-service`](https://github.com/Bhupendra-Gehlot1/looma-service) |
| Content (this repo)| `main` is the live branch                                                               |

## Structure

```
content/pages/<slug>.md              guest pages (public). Guests add new ones; admins edit live ones
content/users/<username>/<slug>.md   each registered person's pages (addressed as <username>/<slug>)
accounts/<username>/account.md       registered accounts (password hash, no email); written by the service
scripts/validate-pages.mjs           page validator, used by CI and runnable locally
scripts/notify-live.mjs              tells the backend which pages went live
.github/workflows/                   validate-pages and page-live
```

**Do not edit `accounts/` by hand and do not push to `main` directly.** The service writes both, using
the "Looma Publisher" GitHub App.

## Publishing flow

```mermaid
sequenceDiagram
  participant E as Editor (Decap)
  participant S as looma-service
  participant G as GitHub (this repo)
  E->>S: Save
  S->>G: push cms/<id>, open PR into main
  G->>G: validate-pages runs on the PR
  E->>S: Publish (once the check is green)
  S->>G: merge the PR
  G->>G: page-live runs on the push to main
  G->>S: POST /internal/pages/published {slugs, commit}
  S-->>E: page is live
```

1. **Save** in Decap: Looma pushes a `cms/<id>` branch and opens a pull request against `main`.
2. **`validate-pages`** runs on the PR and checks front matter, layout, required fields and https URLs.
   Decap shows _In review_ until the check is green, then _Ready_.
3. **Publish** merges the PR through the GitHub API (with `Looma-Maker` and `Looma-Published-By` trailers).
4. **`page-live`** runs on the push to `main`, works out which pages changed and posts
   `{ slugs, commit }` to the backend, which clears its cache and finishes the Publish.

## Workflows

- **`validate-pages`** (pull request → `main`): runs `npm ci` and `node scripts/validate-pages.mjs`. It has
  no path filter on purpose: a PR with no check run would stay "pending" forever and Publish would be
  refused.
- **`page-live`** (push → `main`): `scripts/notify-live.mjs` diffs the push, maps
  `content/pages/<slug>.md` to `slug` and `content/users/<username>/<slug>.md` to `username/slug`, and
  posts to the backend with the `x-looma-callback-secret` header. It retries network, 408, 429 and 5xx
  failures with backoff (the backend may be waking up) and skips pushes that changed no pages. Account
  registrations also push to `main`, so you will see runs that skip.

### Repository configuration

| Kind     | Name                    | Value                                                                       |
| -------- | ----------------------- | --------------------------------------------------------------------------- |
| Variable | `LOOMA_CALLBACK_URL`    | `https://looma-service.onrender.com/looma-service/internal/pages/published` |
| Secret   | `LOOMA_CALLBACK_SECRET` | Same value as `PAGES_CALLBACK_SECRET` on the service                        |

Also required:

- Settings → General → **allow merge commits** (Publish uses the merge method).
- A GitHub App installed on this repo with Contents (read/write), Pull requests (read/write), Checks (read),
  Commit statuses (read) and Metadata (read).
- No "require pull request" or required-status-check rule on `main`, unless the App is allowed to bypass it
  (account registration commits straight to `main`).
- Keep this repository **private**: it holds account password hashes and people's drafts.

## Content format

Every page is YAML front matter followed by Markdown. For `content/pages/hello.md`:

```md
---
layout: article
title: Hello
slug: hello
---

Body text.
```

- `layout` is required and must be one of: `article`, `table`, `gallery`, `sections`, `cards`, `people`,
  `faq`, `steps`, `timeline`, `changelog`, `checklist`, `quotes`, `stats`, `links`, `contact`.
  The source of truth is `looma/src/decap/layouts.ts` and `config.ts`; this repo's validator mirrors
  them. **Change all three together.**
- `title` is required. `slug` is optional; when present it must match the file name and use lowercase
  letters, numbers and single dashes.
- List layouts require their list: `rows` plus `headers` for `table`, or `images`, `sections`, `cards`,
  `people`, `faqs`, `steps`, `events`, `releases`, `items`, `quotes`, `stats`, `links`, `contacts`.
  Each row needs its layout's required fields.
- Image and link addresses must start with `https://`.
- The body is the Markdown below the front matter, not a front-matter key called `body`.
- A person's folder cannot be named `pages`.

## Validate locally

Requires Node 22+.

```sh
npm ci
npm run validate                     # all of content/pages and content/users
node scripts/validate-pages.mjs path/to/page.md path/to/folder
```

The validator prints each file and problem and exits `1` when a page is invalid (`2` on usage errors).

## Troubleshooting

| Symptom                                   | Check                                                                          |
| ----------------------------------------- | ------------------------------------------------------------------------------ |
| Editor stuck on "In review"               | Open the PR: is `validate-pages` running, failing, or missing?                 |
| Publish returns but the page is not live  | Look at the `page-live` run: wrong `LOOMA_CALLBACK_URL`, secret mismatch, or backend asleep |
| `page-live` fails with HTTP 401/403       | `LOOMA_CALLBACK_SECRET` does not equal the service's `PAGES_CALLBACK_SECRET`   |
| Merge fails                               | Merge commits disabled, or branch protection blocks the App                    |
| A new layout field is rejected            | Update the validator, `layouts.ts` and `config.ts` together                    |
