#!/usr/bin/env node
/**
 * Validate Decap page files in the content repository.
 *
 * A page is Markdown with a YAML front matter block and its body below it. The
 * front matter must name a known layout and carry that layout's required fields;
 * addresses must be https; the body is the Markdown below the front matter (not a
 * front-matter key called `body`).
 *
 * Usage:
 *   node scripts/validate-pages.mjs
 *   node scripts/validate-pages.mjs --content-dir content/pages --users-dir content/users
 *   node scripts/validate-pages.mjs path/to/page.md path/to/folder
 *
 * Exits 0 when every file is valid, 1 when a file is invalid, 2 on usage errors.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';
import { parse } from 'yaml';

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HTTPS = /^https:\/\/[^/]/i;

/**
 * The layouts and their list fields, mirroring looma/src/decap/layouts.ts and
 * looma/src/decap/config.ts. Change all three together.
 *
 * A field is `required`, an https URL (`url`), a boolean, or one of the enum values.
 * `headers` is the table's column names; Decap can store them as strings or as a
 * one-field list of `{ column }` objects, so both are accepted.
 */
const LAYOUTS = {
  article: { list: null, body: true },
  table: {
    list: 'rows',
    body: true,
    headers: { kind: 'headers', required: true },
    listFields: {
      rows: {
        cells: { kind: 'cells', required: true },
      },
    },
  },
  gallery: {
    list: 'images',
    listFields: {
      images: {
        image: { kind: 'url', required: true },
        caption: { kind: 'string' },
        alt: { kind: 'string' },
      },
    },
  },
  sections: {
    list: 'sections',
    listFields: {
      sections: {
        heading: { kind: 'string', required: true },
        text: { kind: 'string' },
        image: { kind: 'url' },
        side: { kind: 'enum', values: ['left', 'right'] },
      },
    },
  },
  cards: {
    list: 'cards',
    listFields: {
      cards: {
        title: { kind: 'string', required: true },
        text: { kind: 'string' },
        image: { kind: 'url' },
        url: { kind: 'url' },
      },
    },
  },
  people: {
    list: 'people',
    listFields: {
      people: {
        name: { kind: 'string', required: true },
        role: { kind: 'string', required: true },
        quote: { kind: 'string' },
        image: { kind: 'url' },
      },
    },
  },
  faq: {
    list: 'faqs',
    listFields: {
      faqs: {
        question: { kind: 'string', required: true },
        answer: { kind: 'string', required: true },
      },
    },
  },
  steps: {
    list: 'steps',
    listFields: {
      steps: {
        title: { kind: 'string', required: true },
        text: { kind: 'string' },
        image: { kind: 'url' },
      },
    },
  },
  timeline: {
    list: 'events',
    listFields: {
      events: {
        date: { kind: 'string', required: true },
        title: { kind: 'string', required: true },
        text: { kind: 'string' },
      },
    },
  },
  changelog: {
    list: 'releases',
    listFields: {
      releases: {
        version: { kind: 'string', required: true },
        date: { kind: 'string' },
        notes: { kind: 'string' },
      },
    },
  },
  checklist: {
    list: 'items',
    listFields: {
      items: {
        text: { kind: 'string', required: true },
        done: { kind: 'boolean' },
      },
    },
  },
  quotes: {
    list: 'quotes',
    listFields: {
      quotes: {
        text: { kind: 'string', required: true },
        author: { kind: 'string' },
        role: { kind: 'string' },
      },
    },
  },
  stats: {
    list: 'stats',
    listFields: {
      stats: {
        value: { kind: 'string', required: true },
        label: { kind: 'string', required: true },
      },
    },
  },
  links: {
    list: 'links',
    listFields: {
      links: {
        label: { kind: 'string', required: true },
        url: { kind: 'url', required: true },
        description: { kind: 'string' },
      },
    },
  },
  contact: {
    list: 'contacts',
    listFields: {
      contacts: {
        label: { kind: 'string', required: true },
        value: { kind: 'string', required: true },
        url: { kind: 'url' },
      },
    },
  },
};

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function checkString(value, path, errors, { required = false, https = false } = {}) {
  if (value === undefined || value === null) {
    if (required) errors.push(`${path}: required`);
    return;
  }
  if (typeof value !== 'string') {
    errors.push(`${path}: expected a string`);
    return;
  }
  if (value.trim() === '') {
    if (required) errors.push(`${path}: must not be empty`);
    return;
  }
  if (https && !HTTPS.test(value)) errors.push(`${path}: must start with https://`);
}

function checkBoolean(value, path, errors, { required = false } = {}) {
  if (value === undefined || value === null) {
    if (required) errors.push(`${path}: required`);
    return;
  }
  if (typeof value !== 'boolean') errors.push(`${path}: expected true or false`);
}

function checkEnum(value, path, errors, values, { required = false } = {}) {
  if (value === undefined || value === null) {
    if (required) errors.push(`${path}: required`);
    return;
  }
  if (!values.includes(value)) errors.push(`${path}: expected one of ${values.join(', ')}`);
}

function checkStringList(value, path, errors, { required = false, allowEmpty = true } = {}) {
  if (value === undefined || value === null) {
    if (required) errors.push(`${path}: required`);
    return;
  }
  if (!Array.isArray(value)) {
    errors.push(`${path}: expected a list`);
    return;
  }
  if (!allowEmpty && value.length === 0) errors.push(`${path}: must not be empty`);
  value.forEach((item, index) => {
    if (typeof item !== 'string') errors.push(`${path}[${index}]: expected a string`);
    else if (item.trim() === '') errors.push(`${path}[${index}]: must not be empty`);
  });
}

function checkHeaders(value, path, errors) {
  if (value === undefined || value === null) {
    errors.push(`${path}: required`);
    return;
  }
  if (!Array.isArray(value)) {
    errors.push(`${path}: expected a list`);
    return;
  }
  value.forEach((item, index) => {
    if (typeof item === 'string') {
      if (item.trim() === '') errors.push(`${path}[${index}]: must not be empty`);
    } else if (isPlainObject(item)) {
      if (typeof item.column !== 'string' || item.column.trim() === '') {
        errors.push(`${path}[${index}].column: required`);
      }
    } else {
      errors.push(`${path}[${index}]: expected a string or an object with a column`);
    }
  });
}

function checkItem(item, spec, path, errors) {
  if (!isPlainObject(item)) {
    errors.push(`${path}: expected a mapping`);
    return;
  }
  for (const [field, fieldSpec] of Object.entries(spec)) {
    const fieldPath = `${path}.${field}`;
    switch (fieldSpec.kind) {
      case 'string':
        checkString(item[field], fieldPath, errors, { required: fieldSpec.required });
        break;
      case 'url':
        checkString(item[field], fieldPath, errors, {
          required: fieldSpec.required,
          https: true,
        });
        break;
      case 'boolean':
        checkBoolean(item[field], fieldPath, errors, { required: fieldSpec.required });
        break;
      case 'enum':
        checkEnum(item[field], fieldPath, errors, fieldSpec.values, {
          required: fieldSpec.required,
        });
        break;
      case 'cells':
        checkStringList(item[field], fieldPath, errors, {
          required: fieldSpec.required,
          allowEmpty: false,
        });
        break;
      default:
        errors.push(`${path}: unknown field type ${fieldSpec.kind}`);
    }
  }
}

function splitFrontMatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!match) return null;
  let frontMatter;
  try {
    frontMatter = parse(match[1]);
  } catch (error) {
    return { error: `invalid YAML front matter: ${error.message}` };
  }
  return { frontMatter, body: text.slice(match[0].length) };
}

function validatePage(text, label, name, errors) {
  const parsed = splitFrontMatter(text);
  if (!parsed) {
    errors.push(`${label}: missing YAML front matter (start with --- and close with ---)`);
    return;
  }
  if (parsed.error) {
    errors.push(`${label}: ${parsed.error}`);
    return;
  }
  const { frontMatter, body } = parsed;
  if (!isPlainObject(frontMatter)) {
    errors.push(`${label}: front matter must be a mapping`);
    return;
  }
  if (Object.hasOwn(frontMatter, 'body')) {
    errors.push(
      `${label}: the page body is the Markdown below the front matter, not a front-matter key; remove it`,
    );
  }

  const layout = frontMatter.layout;
  if (typeof layout !== 'string' || layout.trim() === '') {
    errors.push(`${label}: layout: required`);
    return;
  }
  const def = LAYOUTS[layout];
  if (!def) {
    errors.push(`${label}: layout: unknown layout "${layout}"`);
    return;
  }

  if (typeof frontMatter.title !== 'string' || frontMatter.title.trim() === '') {
    errors.push(`${label}: title: required and must not be empty`);
  }

  if (frontMatter.slug !== undefined) {
    if (
      typeof frontMatter.slug !== 'string' ||
      !SLUG.test(frontMatter.slug) ||
      frontMatter.slug.length > 80
    ) {
      errors.push(
        `${label}: slug: lowercase letters, numbers and dashes only, like legal-privacy`,
      );
    } else if (frontMatter.slug !== name) {
      errors.push(`${label}: slug does not match the file name "${name}"`);
    }
  }

  if (def.headers) checkHeaders(frontMatter.headers, `${label}: headers`, errors);

  if (def.list) {
    const list = frontMatter[def.list];
    if (!Array.isArray(list)) {
      errors.push(`${label}: ${def.list}: expected a list`);
    } else {
      const spec = def.listFields[def.list];
      list.forEach((item, index) => checkItem(item, spec, `${label}: ${def.list}[${index}]`, errors));
      if (list.length === 0 && body.trim() === '') {
        errors.push(`${label}: ${def.list}: the page has no rows and no body`);
      }
    }
  }

  if (def.body && def.list === null && body.trim() === '') {
    errors.push(`${label}: body: required for the article layout (the text is below the front matter)`);
  }
}

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(path));
    else if (entry.isFile() && entry.name.endsWith('.md')) files.push(path);
  }
  return files.sort();
}

function slugForFile(file, root) {
  return relative(root, file).split(sep).join('/').replace(/\.md$/, '');
}

function collectFiles(paths) {
  const roots = paths.length
    ? paths.map((path) => ({
        path,
        mode: basename(path).toLowerCase() === 'users' ? 'users' : 'guest',
      }))
    : [
        { path: 'content/pages', mode: 'guest' },
        { path: 'content/users', mode: 'users' },
      ];

  const files = [];
  for (const root of roots) {
    if (!existsSync(root.path)) {
      console.warn(`skip: ${root.path} (not found)`);
      continue;
    }
    if (statSync(root.path).isFile()) {
      files.push({ file: root.path, mode: 'guest', slug: basename(root.path, '.md'), name: basename(root.path, '.md') });
      continue;
    }
    for (const file of walk(root.path)) {
      files.push({
        file,
        mode: root.mode,
        slug: slugForFile(file, root.path),
        name: basename(file, '.md'),
      });
    }
  }
  return files;
}

function printUsage() {
  console.log(`Usage: node scripts/validate-pages.mjs [options] [path...]

Validates Decap page Markdown in the content repository.

Options:
  --content-dir <dir>  guest pages folder (default: content/pages)
  --users-dir <dir>    per-person pages folder (default: content/users)
  -h, --help           show this help

Positional paths replace the default folders and may be files or folders.`);
}

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  printUsage();
  process.exit(0);
}

const options = { contentDir: 'content/pages', usersDir: 'content/users', paths: [] };
for (let index = 0; index < args.length; index += 1) {
  const arg = args[index];
  if (arg === '--content-dir') options.contentDir = args[++index];
  else if (arg === '--users-dir') options.usersDir = args[++index];
  else if (arg === '--help' || arg === '-h') {
    printUsage();
    process.exit(0);
  } else if (arg.startsWith('--')) {
    console.error(`Unknown option: ${arg}`);
    printUsage();
    process.exit(2);
  } else options.paths.push(arg);
}

if (!options.contentDir || !options.usersDir) {
  console.error('Both --content-dir and --users-dir need a value.');
  process.exit(2);
}

const files = collectFiles([...options.paths]);
const errors = [];
let checked = 0;

for (const { file, mode, slug, name } of files) {
  checked += 1;
  const parts = slug.split('/');
  const validKey =
    mode === 'users'
      ? parts.length === 2 &&
        parts.every((part) => SLUG.test(part) && part.length <= 80) &&
        parts[1] !== 'pages'
      : parts.length === 1 && SLUG.test(parts[0]) && parts[0].length <= 80;
  if (!validKey) {
    errors.push(
      `${file}: invalid page key "${slug}": use lowercase letters, numbers and dashes, like legal-privacy; a person's folder cannot be named "pages"`,
    );
    continue;
  }
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    errors.push(`${file}: could not read file: ${error.message}`);
    continue;
  }
  validatePage(text, `${slug} (${file})`, name, errors);
}

if (errors.length > 0) {
  for (const error of errors) console.error(error);
  console.error(`\nInvalid: ${errors.length} problem(s) in ${checked} file(s).`);
  process.exit(1);
}

console.log(`Validated ${checked} page file(s).`);