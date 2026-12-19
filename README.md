# looma-templates

Durable content repository for **Looma**. Pages are Markdown files edited in
[Decap CMS](https://decapcms.org) and published through GitHub pull requests.

## Structure

- `content/pages/<slug>.md` — guest pages (public). A guest session can add new ones;
  admins can edit existing ones.
- `content/users/<username>/<slug>.md` — each registered person's own pages (addressed
  as `<username>/<slug>`); only that person can edit them, and admins can edit guest pages.
- `accounts/<username>/account.md` — registered accounts (scrypt password hash, no email);
  written by the service, not edited in Decap.

## Publishing flow

1. An editor saves a page in Decap → Looma pushes a `cms/<id>` branch and opens a pull
   request against `main`.
2. `validate-pages` runs on the PR (front matter, layout, required fields, https URLs).
   Decap shows _In review_ until the check is green, then _Ready_.
3. Publish merges the PR through the GitHub API (with `Looma-Maker` and
   `Looma-Published-By` trailers), then triggers `page-live`.
4. `page-live` sends the changed page keys and the merge commit to
   `POST /looma-service/internal/pages/published`; the backend clears its cache and the
   page goes live.

Without GitHub publishing (`PAGES_PUBLISH_VIA_PR=false`), any editor can approve and
publish directly in the local bare repository.

The live branch is `main`. Do not push directly to `main` except through Looma's publish
flow.

## Workflows and secrets

- `validate-pages` (pull request → `main`): checks every page under `content/pages` and
  `content/users`. It needs `npm ci` (the `yaml` package) and exits non-zero on invalid pages.
- `page-live` (push → `main`): diffs the push, maps `content/pages/<slug>.md` to `slug`
  and `content/users/<username>/<slug>.md` to `username/slug`, and posts
  `{slugs, commit}` to `LOOMA_CALLBACK_URL` with `x-looma-callback-secret`. It retries
  network/408/429/5xx failures and skips pushes with no page changes.

Repository configuration:

- Variable `LOOMA_CALLBACK_URL` = `https://<host>/looma-service/internal/pages/published`
  (the looma-service host, not this repo).
- Secret `LOOMA_CALLBACK_SECRET` = the same value as the service's `PAGES_CALLBACK_SECRET`.

## Content format

Every page starts with YAML front matter and has its Markdown body below it. For
`content/pages/hello.md`:

```md
---
layout: article
title: Hello
slug: hello
---

Body text.
```

- `layout` is required and must be one of the layouts in `looma/src/decap/layouts.ts`:
  article, table, gallery, sections, cards, people, faq, steps, timeline, changelog,
  checklist, quotes, stats, links, contact. Change them in the frontend and this README
  together.
- `title` is required. `slug` is optional; when present it must match the file name and
  use lowercase letters, numbers and single dashes.
- List layouts require their list: `rows` plus `headers` for `table`, or `images`,
  `sections`, `cards`, `people`, `faqs`, `steps`, `events`, `releases`, `items`,
  `quotes`, `stats`, `links`, `contacts`. Each row needs its layout's required fields.
- Image/link addresses must start with `https://`. The body is Markdown below the front
  matter, not a front-matter key called `body`.

Validate locally:

```sh
npm ci
npm run validate
```

The validator exits non-zero and prints each file/problem when a page is invalid.