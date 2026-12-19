# looma-templates

Durable content repository for **Looma**. Pages are Markdown files edited in
[Decap CMS](https://decapcms.org) and published through GitHub pull requests.

## Structure

- `content/pages/<slug>.md` — guest pages (public, written by admins)
- `content/users/<username>/<slug>.md` — each registered person's own pages
- `accounts/<username>/account.md` — registered accounts (scrypt password hash, no email)

## Publishing flow

1. An editor saves a page in Decap → Looma pushes a `cms/<id>` branch and opens a pull request against `main`
2. GitHub Checks run on the PR
3. Publish merges the PR into `main`, then calls `POST /looma-service/internal/pages/published` on the backend
4. The backend clears its delivery cache and the page goes live

The live branch is `main`. Do not push directly to `main` except through Looma's publish flow.
