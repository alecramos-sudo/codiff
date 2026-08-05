import { expect, test } from 'vite-plus/test';
import { parseReadingDiffFiles } from '../lib/reading-diff.ts';
import type { ChangedFile, ReadingDiff, RepositoryState } from '../types.ts';

// meat keeps the original full-diff line numbers in its `@@` headers and
// replaces elided code with a literal `...` placeholder line.
const smartDiff = `diff --git a/core/lib/diff.ts b/core/lib/diff.ts
--- a/core/lib/diff.ts
+++ b/core/lib/diff.ts
@@ -120,24 +120,31 @@ export const parseSection = () => {
 const before = 1;
-const removed = 2;
+const added = 2;
+  ...
 const after = 3;
diff --git a/docs/notes.md b/docs/notes.md
--- a/docs/notes.md
+++ b/docs/notes.md
@@ -1,8 +1,9 @@
 # Notes
+  ...
`;

const readingDiff: ReadingDiff = {
  elision: 'kept 52/66 changed lines in 2/7 files',
  generatedAt: 1,
  smartDiff,
  summary: 'Rewrites the diff parser and updates the notes.',
};

const changedFile = (path: string, kind: ChangedFile['sections'][number]['kind']): ChangedFile => ({
  fingerprint: `real:${path}`,
  path,
  sections: [
    {
      binary: false,
      id: `${path}:${kind}`,
      kind,
      loadState: 'ready',
      patch: `diff --git a/${path} b/${path}\n`,
    },
  ],
  status: 'modified',
});

const state: RepositoryState = {
  branch: 'main',
  files: [changedFile('core/lib/diff.ts', 'staged')],
  generatedAt: 2,
  launchPath: '/repo',
  root: '/repo',
  source: { type: 'working-tree' },
};

test('splits a reading diff into one synthetic changed file per file', () => {
  const files = parseReadingDiffFiles(readingDiff, state);

  expect(files.map((file) => file.path)).toEqual(['core/lib/diff.ts', 'docs/notes.md']);
  expect(files[0].sections).toHaveLength(1);
  expect(files[0].sections[0].id).toBe('core/lib/diff.ts:reading:0');
  expect(files[0].sections[0].patch).toContain('@@ -120,24 +120,31 @@');
  expect(files[0].sections[0].patch).toContain('+  ...');
  expect(files[0].sections[0].patch).not.toContain('docs/notes.md');
  expect(files[1].sections[0].patch.startsWith('diff --git a/docs/notes.md')).toBe(true);
});

test('carries the real file status and section kind into the reading diff', () => {
  const [tracked, untracked] = parseReadingDiffFiles(readingDiff, state);

  expect(tracked.status).toBe('modified');
  expect(tracked.sections[0].kind).toBe('staged');
  // A file that is absent from the repository state still parses.
  expect(untracked.status).toBe('modified');
  expect(untracked.sections[0].kind).toBe('commit');
});

test('gives reading diff files fingerprints distinct from the real diff', () => {
  const files = parseReadingDiffFiles(readingDiff, state);

  expect(files[0].fingerprint).not.toBe(state.files[0].fingerprint);
  expect(files[0].fingerprint).toContain('reading:');
  expect(files[0].sections[0].summary?.fingerprint).toContain('reading:');
  expect(new Set(files.map((file) => file.fingerprint)).size).toBe(files.length);
});

test('keeps reading diff sections from loading real file contents', () => {
  const [file] = parseReadingDiffFiles(readingDiff, state);

  expect(file.sections[0].summary?.canLoad).toBe(false);
  expect(file.sections[0].newFile).toBe(undefined);
  expect(file.sections[0].oldFile).toBe(undefined);
});

test('keeps same-path blocks distinct for staged plus unstaged changes', () => {
  // The same file abridged twice with equal-length patches — ids and
  // fingerprints must still be unique or the renderer caches collide.
  const block = `diff --git a/src/app.ts b/src/app.ts
--- a/src/app.ts
+++ b/src/app.ts
@@ -1,4 +1,4 @@
+  ...
`;
  const files = parseReadingDiffFiles({ ...readingDiff, smartDiff: `${block}${block}` }, state);

  expect(files).toHaveLength(2);
  expect(files.map((file) => file.path)).toEqual(['src/app.ts', 'src/app.ts']);
  expect(files[0].sections[0].id).not.toBe(files[1].sections[0].id);
  expect(files[0].fingerprint).not.toBe(files[1].fingerprint);
  expect(files[0].sections[0].summary?.fingerprint).not.toBe(
    files[1].sections[0].summary?.fingerprint,
  );
});

test('regenerated equal-length content changes the fingerprint', () => {
  // Switching models regenerates the abridgment; the renderer's parsed-diff
  // cache must not serve the previous content for an equal-length patch.
  const abridge = (line: string) =>
    parseReadingDiffFiles(
      {
        ...readingDiff,
        smartDiff: `diff --git a/src/app.ts b/src/app.ts\n--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1,4 +1,4 @@\n+${line}\n`,
      },
      state,
    )[0];

  const first = abridge('const value = 1;');
  const second = abridge('const other = 2;');
  expect(first.sections[0].patch.length).toBe(second.sections[0].patch.length);
  expect(first.fingerprint).not.toBe(second.fingerprint);
  expect(first.sections[0].summary?.fingerprint).not.toBe(second.sections[0].summary?.fingerprint);
});

test('reads quoted and renamed paths out of the diff header', () => {
  const files = parseReadingDiffFiles(
    {
      ...readingDiff,
      smartDiff: `diff --git "a/src/old name.ts" "b/src/new name.ts"
--- "a/src/old name.ts"
+++ "b/src/new name.ts"
@@ -1,4 +1,4 @@
+  ...
`,
    },
    state,
  );

  expect(files).toHaveLength(1);
  expect(files[0].path).toBe('src/new name.ts');
  expect(files[0].oldPath).toBe('src/old name.ts');
});
