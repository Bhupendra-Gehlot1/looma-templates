#!/usr/bin/env node
/**
 * Tell looma-service that pages on the live branch are live.
 *
 * The page-live workflow runs on every push to `main`. This script finds the page
 * Markdown files that changed in that push, maps them to the service's page keys
 * (`slug` for content/pages, `username/slug` for content/users), and POSTs
 * `{ slugs, commit }` with the shared callback secret. The service clears its cache
 * for those pages and resolves any Publish waiting for this merge commit.
 *
 * Required environment:
 *   LOOMA_CALLBACK_URL   https://<host>/looma-service/internal/pages/published
 *   LOOMA_CALLBACK_SECRET same value as PAGES_CALLBACK_SECRET on the service
 *
 * Optional:
 *   COMMIT   the commit that is live (default: GITHUB_SHA)
 *   BEFORE   the previous tip of the branch (default: GITHUB_BEFORE)
 *
 * Retryable failures (network, timeout, HTTP 408/429/5xx) are retried with backoff.
 * Other HTTP errors and missing configuration fail the job. The secret is never
 * logged.
 */
import { execFileSync } from 'node:child_process';

const ZERO_SHA = /^0{40}$/;
const GUEST_PAGE = /^content\/pages\/([^/]+)\.md$/;
const USER_PAGE = /^content\/users\/([^/]+)\/([^/]+)\.md$/;

const url = process.env.LOOMA_CALLBACK_URL;
const secret = process.env.LOOMA_CALLBACK_SECRET;
const commit = process.env.COMMIT ?? process.env.GITHUB_SHA;
const before = process.env.BEFORE ?? process.env.GITHUB_BEFORE;

function fail(message) {
  console.error(`notify-live: ${message}`);
  process.exit(1);
}

if (!url) fail('LOOMA_CALLBACK_URL is not set');
if (!secret) fail('LOOMA_CALLBACK_SECRET is not set');
if (!commit) fail('no commit SHA (set COMMIT or GITHUB_SHA)');

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

function pageSlug(path) {
  const guest = GUEST_PAGE.exec(path);
  if (guest) return guest[1];
  const user = USER_PAGE.exec(path);
  if (user) return `${user[1]}/${user[2]}`;
  return null;
}

function changedPageSlugs(base, head) {
  let output;
  try {
    output =
      !base || ZERO_SHA.test(base)
        ? git(['ls-tree', '-r', '--name-only', head])
        : git(['diff', '--name-only', base, head]);
  } catch (error) {
    fail(`could not read the git diff: ${error.message}`);
  }
  const slugs = new Set();
  for (const line of output.split('\n')) {
    const path = line.trim();
    if (!path) continue;
    const slug = pageSlug(path);
    if (slug) slugs.add(slug);
  }
  return [...slugs].sort();
}

const slugs = changedPageSlugs(before, commit);
if (slugs.length === 0) {
  console.log('No page files changed; skipping the live callback.');
  process.exit(0);
}

const body = JSON.stringify({ slugs, commit });
const attempts = 4;

for (let attempt = 1; attempt <= attempts; attempt += 1) {
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-looma-callback-secret': secret,
      },
      body,
      signal: AbortSignal.timeout(90_000),
    });

    if (response.ok) {
      console.log(`Notified Looma: ${slugs.length} page(s) live at ${commit}.`);
      process.exit(0);
    }

    const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
    if (!retryable) {
      console.error(`notify-live: the callback was rejected (HTTP ${response.status}).`);
      process.exit(1);
    }
    console.error(`notify-live: callback attempt ${attempt}/${attempts} failed (HTTP ${response.status}).`);
  } catch (error) {
    console.error(`notify-live: callback attempt ${attempt}/${attempts} failed: ${error.message}`);
  }

  if (attempt < attempts) {
    const delay = 1_000 * 2 ** (attempt - 1);
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
}

console.error('notify-live: could not confirm that the pages are live.');
process.exit(1);
