import { BookOpenTextIcon as BookOpenText } from '@phosphor-icons/react/BookOpenText';
import { useMemo, type ComponentProps } from 'react';
import type { ReadingDiffError, ReviewScrollTarget } from '../../lib/app-types.ts';
import { parseReadingDiffFiles } from '../../lib/reading-diff.ts';
import type { ReadingDiff, RepositoryState } from '../../types.ts';
import type { ReviewDiffBlock } from './ReviewCodeView.tsx';
import { WalkthroughDiffSurface } from './walkthrough/WalkthroughDiffSurface.tsx';

const ignoreActiveBlockChange = () => {};

/**
 * The abridged review mode: meat's reading diff plus the manifest of what it
 * left out. The full diff stays one mode switch away.
 *
 * The rendered files are synthetic — their sections carry only meat's abridged
 * patch — so the surface is read-only: line selection would anchor comments to
 * sections that do not exist in the repository state.
 */
export function ReadingDiffView({
  error,
  loading,
  readingDiff,
  reviewProps,
  scrollTarget,
  state,
}: {
  error: ReadingDiffError | null;
  loading: boolean;
  readingDiff: ReadingDiff | null;
  reviewProps: ComponentProps<typeof WalkthroughDiffSurface>['reviewProps'];
  scrollTarget: ReviewScrollTarget | null;
  state: RepositoryState;
}) {
  const files = useMemo(
    () => (readingDiff ? parseReadingDiffFiles(readingDiff, state) : []),
    [readingDiff, state],
  );
  const blocks = useMemo<ReadonlyArray<ReviewDiffBlock>>(
    () =>
      readingDiff
        ? [
            {
              header: (
                <div className="reading-diff-header">
                  <div className="reading-diff-title">
                    <BookOpenText aria-hidden size={16} weight="bold" />
                    <strong>Reading diff</strong>
                    <span className="reading-diff-elision">{readingDiff.elision}</span>
                  </div>
                  {readingDiff.summary ? (
                    <p className="reading-diff-summary">{readingDiff.summary}</p>
                  ) : null}
                  <p className="reading-diff-hint">
                    <code className="walkthrough-inline-code">...</code> stands in for elided code.
                    Switch to Tree or Walkthrough for the full diff.
                  </p>
                </div>
              ),
              id: 'reading:header',
            },
            ...files.map((file) => ({
              file,
              id: `reading:${file.sections[0].id}`,
            })),
          ]
        : [],
    [files, readingDiff],
  );
  const readingReviewProps = useMemo(() => ({ ...reviewProps, isReadOnly: true }), [reviewProps]);

  if (loading) {
    return <div className="loading codex">Abridging diff with meat…</div>;
  }

  if (error) {
    return (
      <div className="empty-state">
        <div className="empty-panel squircle">
          <strong>Reading diff unavailable</strong>
          <p className="reading-diff-reason" title={error.reason}>
            {error.reason}
          </p>
        </div>
      </div>
    );
  }

  if (!readingDiff) {
    return (
      <div className="empty-state">
        <div className="empty-panel squircle">
          <strong>No reading diff yet</strong>
          <span>meat abridges the current diff as soon as this mode is opened.</span>
        </div>
      </div>
    );
  }

  return (
    <WalkthroughDiffSurface
      blocks={blocks}
      onActiveBlockChange={ignoreActiveBlockChange}
      reviewProps={readingReviewProps}
      scrollTarget={scrollTarget}
    />
  );
}
