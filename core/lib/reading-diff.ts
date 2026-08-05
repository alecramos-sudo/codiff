import type { ChangedFile, DiffSection, ReadingDiff, RepositoryState } from '../types.ts';

const diffGitHeaderPattern = /^diff --git (.+)$/;

const unquoteGitPath = (value: string) => {
  if (!value.startsWith('"')) {
    return value;
  }

  try {
    return JSON.parse(value) as string;
  } catch {
    return value.slice(1, value.endsWith('"') ? -1 : undefined);
  }
};

/** Split `diff --git a/<old> b/<new>` into its two (possibly quoted) paths. */
const splitDiffGitHeader = (line: string) => {
  const match = line.match(diffGitHeaderPattern);
  if (!match) {
    return null;
  }

  const paths: Array<string> = [];
  const value = match[1];
  let index = 0;
  while (index < value.length && paths.length < 2) {
    while (value[index] === ' ') {
      index += 1;
    }

    if (value[index] === '"') {
      let end = index + 1;
      let escaped = false;
      while (end < value.length) {
        const char = value[end];
        if (char === '"' && !escaped) {
          end += 1;
          break;
        }
        escaped = char === '\\' && !escaped;
        end += 1;
      }
      paths.push(unquoteGitPath(value.slice(index, end)));
      index = end;
      continue;
    }

    const end = value.indexOf(' ', index);
    if (end === -1) {
      paths.push(value.slice(index));
      break;
    }

    paths.push(value.slice(index, end));
    index = end + 1;
  }

  return paths.length === 2 ? paths : null;
};

const stripGitDiffPrefix = (path: string) =>
  path.startsWith('a/') || path.startsWith('b/') ? path.slice(2) : path;

/** FNV-1a over the patch text, so equal-length regenerations do not collide. */
const hashPatch = (patch: string) => {
  let hash = 0x81_1c_9d_c5;
  for (let index = 0; index < patch.length; index++) {
    hash ^= patch.codePointAt(index) ?? 0;
    hash = Math.imul(hash, 0x01_00_01_93);
  }
  return (hash >>> 0).toString(16);
};

/**
 * A block-index + patch-content + path signature. The parsed-diff cache is
 * keyed by the file fingerprint and the section id, so a reading-diff file must
 * never reuse the fingerprint of the full-diff file it abridges, a path that
 * appears twice in the smart diff (staged plus unstaged changes) must not reuse
 * the signature of its sibling block, and a regenerated abridgment (new model,
 * new meat run) with different content must not reuse the previous signature.
 */
const readingSignature = (index: number, path: string, patch: string) =>
  `reading:${index}:${patch.length}:${hashPatch(patch)}:${path}`;

/**
 * Split a meat `smartDiff` into one synthetic `ChangedFile` per file so the
 * regular diff rendering path can display the abridged diff. The synthetic
 * sections are patch-only and marked `canLoad: false`, which keeps context
 * expansion from hydrating them with real file contents — meat's hunk headers
 * keep the original full-diff line numbers, so the elided patch bodies would
 * not line up with the files on disk.
 */
export const parseReadingDiffFiles = (
  readingDiff: ReadingDiff,
  state: RepositoryState,
): ReadonlyArray<ChangedFile> => {
  const { smartDiff } = readingDiff;
  const starts: Array<number> = [];
  const pattern = /^diff --git .+$/gm;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(smartDiff))) {
    starts.push(match.index);
  }

  const filesByPath = new Map(state.files.map((file) => [file.path, file]));
  const files: Array<ChangedFile> = [];
  for (let index = 0; index < starts.length; index += 1) {
    const start = starts[index];
    const patch = smartDiff.slice(start, starts[index + 1] ?? smartDiff.length);
    const newlineIndex = patch.indexOf('\n');
    const paths = splitDiffGitHeader(
      patch.slice(0, newlineIndex === -1 ? patch.length : newlineIndex),
    );
    if (!paths) {
      continue;
    }

    const oldPath = stripGitDiffPrefix(paths[0]);
    const path = stripGitDiffPrefix(paths[1]);
    if (!path) {
      continue;
    }

    const changedFile = filesByPath.get(path);
    const signature = readingSignature(index, path, patch);
    const section: DiffSection = {
      binary: false,
      id: `${path}:reading:${index}`,
      kind: changedFile?.sections[0]?.kind ?? 'commit',
      loadState: 'ready',
      patch,
      summary: {
        canLoad: false,
        fingerprint: signature,
        reason: 'Abridged reading diff.',
      },
    };
    files.push({
      fingerprint: `${changedFile?.fingerprint ?? path}:${signature}`,
      generated: changedFile?.generated,
      oldPath: changedFile?.oldPath ?? (oldPath !== path ? oldPath : undefined),
      path,
      sections: [section],
      status: changedFile?.status ?? 'modified',
    });
  }

  return files;
};
