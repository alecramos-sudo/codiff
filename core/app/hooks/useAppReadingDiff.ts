import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { ReadingDiffError } from '../../lib/app-types.ts';
import { getSourceKey } from '../../lib/source.ts';
import type { ReadingDiff, RepositoryState } from '../../types.ts';

type UseAppReadingDiffOptions = {
  isReadingModeActive: boolean;
  state: RepositoryState | null;
  stateRef: RefObject<RepositoryState | null>;
};

/**
 * A repository state identity that survives in-place section loads. The reading
 * diff only has to be discarded when the underlying diff itself changed.
 */
const getReadingStateKey = (state: RepositoryState | null) =>
  state ? `${state.root}:${getSourceKey(state.source)}:${state.generatedAt}` : '';

export function useAppReadingDiff({
  isReadingModeActive,
  state,
  stateRef,
}: UseAppReadingDiffOptions) {
  const [readingDiff, setReadingDiff] = useState<ReadingDiff | null>(null);
  const [readingDiffError, setReadingDiffError] = useState<ReadingDiffError | null>(null);
  const [readingDiffLoading, setReadingDiffLoading] = useState(false);
  const readingDiffRequestRef = useRef(0);
  const readingStateKey = getReadingStateKey(state);
  const readingStateKeyRef = useRef(readingStateKey);
  const loadedStateKeyRef = useRef<string | null>(null);

  const resetReadingDiff = useCallback(() => {
    readingDiffRequestRef.current += 1;
    loadedStateKeyRef.current = null;
    setReadingDiff(null);
    setReadingDiffError(null);
    setReadingDiffLoading(false);
  }, []);

  const loadReadingDiff = useCallback(
    (source: RepositoryState['source']) => {
      const stateKey = readingStateKeyRef.current;
      if (loadedStateKeyRef.current === stateKey) {
        return;
      }

      loadedStateKeyRef.current = stateKey;
      const request = readingDiffRequestRef.current + 1;
      readingDiffRequestRef.current = request;
      const sourceKey = getSourceKey(source);
      const isCurrentState = () =>
        readingDiffRequestRef.current === request &&
        readingStateKeyRef.current === stateKey &&
        getSourceKey(stateRef.current?.source ?? source) === sourceKey;
      setReadingDiffLoading(true);
      setReadingDiffError(null);
      window.codiff
        .getReadingDiff(source)
        .then((result) => {
          if (!isCurrentState()) {
            return;
          }

          if (result.status === 'ready') {
            setReadingDiff(result.readingDiff);
          } else {
            setReadingDiffError(result);
          }
        })
        .catch((error: unknown) => {
          if (!isCurrentState()) {
            return;
          }

          setReadingDiffError({
            reason: error instanceof Error ? error.message : String(error),
            status: 'unavailable',
          });
        })
        .finally(() => {
          if (readingDiffRequestRef.current === request) {
            setReadingDiffLoading(false);
          }
        });
    },
    [stateRef],
  );

  // A new diff invalidates the abridged one. Regeneration is deliberately not
  // automatic here; reading mode (or `settings.meat.autoPreprocess`) asks for it.
  useEffect(() => {
    if (readingStateKeyRef.current === readingStateKey) {
      return;
    }

    readingStateKeyRef.current = readingStateKey;
    resetReadingDiff();
  }, [readingStateKey, resetReadingDiff]);

  useEffect(() => {
    if (!isReadingModeActive || !state || state.files.length === 0) {
      return;
    }

    loadReadingDiff(state.source);
  }, [isReadingModeActive, loadReadingDiff, state]);

  return {
    loadReadingDiff,
    readingDiff,
    readingDiffError,
    readingDiffLoading,
    resetReadingDiff,
  };
}
