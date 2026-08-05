import { createRequire } from 'node:module';
import { beforeEach, expect, test } from 'vite-plus/test';
import { createCommandTransport } from './helpers/command-transport.ts';

type CommandTransport = ReturnType<typeof createCommandTransport>['transport'];

type MeatResult = {
  elision: string;
  inputTokens: number;
  outputTokens: number;
  smartDiff: string;
  summary: string;
};

const require = createRequire(import.meta.url);
const { MEAT_NOT_FOUND_CODE, getMeatCommand, isMeatNotFoundError, parseMeatOutput, runMeat } =
  require('../meat.cjs') as {
    MEAT_NOT_FOUND_CODE: string;
    getMeatCommand: (binaryPath?: string) => string;
    isMeatNotFoundError: (error: unknown) => boolean;
    parseMeatOutput: (output: string) => MeatResult;
    runMeat: (
      repoRoot: string,
      diffText: string,
      timeoutMessage?: string,
      options?: { binaryPath?: string; commandTransport?: CommandTransport; model?: string },
    ) => Promise<MeatResult>;
  };

const diffText = `diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -1,3 +1,3 @@
-const a = 1;
+const a = 2;
`;

const meatOutput = JSON.stringify({
  elision: 'kept 52/66 changed lines in 3/7 files',
  input_tokens: 1234,
  output_tokens: 567,
  smart_diff: 'diff --git a/a.ts b/a.ts\n',
  summary: 'Renames the counter.',
});

// Spawning meat resolves the login shell environment, so tests either provide
// their own fake shell or run without one.
beforeEach(() => {
  const shell = process.env.SHELL;
  delete process.env.SHELL;
  return () => {
    if (shell === undefined) {
      delete process.env.SHELL;
    } else {
      process.env.SHELL = shell;
    }
  };
});

test('pipes the diff to `meat -json` and parses the abridged result', async () => {
  let stdinText = '';
  const { calls, transport } = createCommandTransport(({ close, stdin, stdout }) => {
    stdin.on('data', (chunk) => {
      stdinText += chunk.toString();
    });
    stdin.on('end', () => {
      stdout(meatOutput);
      close();
    });
  });

  await expect(
    runMeat('/repo', diffText, undefined, { commandTransport: transport }),
  ).resolves.toEqual({
    elision: 'kept 52/66 changed lines in 3/7 files',
    inputTokens: 1234,
    outputTokens: 567,
    smartDiff: 'diff --git a/a.ts b/a.ts\n',
    summary: 'Renames the counter.',
  });

  expect(calls[0].args).toEqual(['-json']);
  expect(calls[0].options.cwd).toBe('/repo');
  expect(stdinText).toBe(diffText);
});

test('passes the configured model through to meat', async () => {
  const { calls, transport } = createCommandTransport(({ close, stdin, stdout }) => {
    stdin.on('data', () => {});
    stdin.on('end', () => {
      stdout(meatOutput);
      close();
    });
  });

  await expect(
    runMeat('/repo', diffText, undefined, { commandTransport: transport, model: 'x' }),
  ).resolves.toMatchObject({ summary: 'Renames the counter.' });

  expect(calls[0].args).toEqual(['-json', '-model', 'x']);
});

test('rejects with a one-line stderr message when meat exits nonzero', async () => {
  const { transport } = createCommandTransport(({ close, stderr, stdin }) => {
    stdin.on('data', () => {});
    stdin.on('end', () => {
      stderr('meat: no API key configured\n  set MEAT_API_KEY\n');
      close(1);
    });
  });

  await expect(
    runMeat('/repo', diffText, undefined, { commandTransport: transport }),
  ).rejects.toThrow('meat: no API key configured set MEAT_API_KEY');
});

test('rejects when meat writes output that is not JSON', async () => {
  const { transport } = createCommandTransport(({ close, stdin, stdout }) => {
    stdin.on('data', () => {});
    stdin.on('end', () => {
      stdout('not json');
      close();
    });
  });

  await expect(
    runMeat('/repo', diffText, undefined, { commandTransport: transport }),
  ).rejects.toThrow('meat returned invalid JSON output.');
  expect(() => parseMeatOutput('not json')).toThrow('meat returned invalid JSON output.');
});

test('rejects a configured meat binary path that is not executable', () => {
  expect(() => getMeatCommand('/tmp/codiff-missing-meat')).toThrow('settings.meat.binaryPath');
  try {
    getMeatCommand('/tmp/codiff-missing-meat');
  } catch (error) {
    expect(error).toMatchObject({ code: MEAT_NOT_FOUND_CODE });
    expect(isMeatNotFoundError(error)).toBe(true);
  }
});
