// @ts-check

const { homedir } = require('node:os');
const { join } = require('node:path');
const { resolveAgentCommandTransport } = require('./agent-command.cjs');
const { findExecutableOnPath, isExecutableFile, oneLine } = require('./agent-shared.cjs');
const { getCommandEnvironment } = require('./login-shell-environment.cjs');

// meat abridges large diffs chunk by chunk, so it can take several minutes on a
// big change. Cached results under ~/.meat return instantly.
const MEAT_TIMEOUT_MS = 300_000;
const MEAT_NOT_FOUND_CODE = 'MEAT_NOT_FOUND';
const MEAT_NOT_FOUND_MESSAGE =
  'meat CLI was not found. Install it with `go install meat.dev/cmd/meat@latest` and verify `meat -h` works in Terminal. Codiff searches PATH, ~/go/bin/meat, ~/.local/bin/meat, /opt/homebrew/bin/meat, and /usr/local/bin/meat. If meat is installed somewhere else, set `settings.meat.binaryPath` in ~/.codiff/codiff.jsonc or launch Codiff with `CODIFF_MEAT_PATH=/absolute/path/to/meat codiff -w`.';

/**
 * @typedef {{
 *   commandTransport?: import('./agent-command.cjs').AgentCommandTransport;
 *   binaryPath?: string;
 *   model?: string;
 *   timeoutMs?: number;
 * }} MeatOptions
 */
/**
 * @typedef {{
 *   elision: string;
 *   inputTokens: number;
 *   outputTokens: number;
 *   smartDiff: string;
 *   summary: string;
 * }} MeatResult
 */

/** @param {string} [detail] */
const createMeatNotFoundError = (detail) =>
  Object.assign(
    new Error(detail ? `${MEAT_NOT_FOUND_MESSAGE} ${detail}` : MEAT_NOT_FOUND_MESSAGE),
    { code: MEAT_NOT_FOUND_CODE },
  );

/** @param {string} [binaryPath] */
const getMeatCommand = (binaryPath) => {
  const configuredPath = binaryPath?.trim();
  if (configuredPath) {
    if (isExecutableFile(configuredPath)) {
      return configuredPath;
    }

    throw createMeatNotFoundError(
      `settings.meat.binaryPath is set to ${JSON.stringify(configuredPath)}, but that file is not executable.`,
    );
  }

  const environmentPath = process.env.CODIFF_MEAT_PATH?.trim();
  if (environmentPath) {
    if (isExecutableFile(environmentPath)) {
      return environmentPath;
    }

    throw createMeatNotFoundError(
      `CODIFF_MEAT_PATH is set to ${JSON.stringify(environmentPath)}, but that file is not executable.`,
    );
  }

  const pathCommand = findExecutableOnPath('meat');
  if (pathCommand) {
    return pathCommand;
  }

  for (const path of [
    join(homedir(), 'go/bin/meat'),
    join(homedir(), '.local/bin/meat'),
    '/opt/homebrew/bin/meat',
    '/usr/local/bin/meat',
  ]) {
    if (isExecutableFile(path)) {
      return path;
    }
  }

  throw createMeatNotFoundError();
};

/** @param {unknown} error */
const isMeatNotFoundError = (error) =>
  Boolean(
    error &&
    typeof error === 'object' &&
    'code' in error &&
    (error.code === MEAT_NOT_FOUND_CODE || error.code === 'ENOENT'),
  );

/** @param {unknown} error */
const getMeatLaunchError = (error) => {
  if (isMeatNotFoundError(error)) {
    return createMeatNotFoundError();
  }

  return error instanceof Error ? error : new Error(String(error ?? ''));
};

/**
 * Parse `meat -json` stdout: {smart_diff, summary, elision, input_tokens, output_tokens}.
 * @param {string} output
 * @returns {MeatResult}
 */
const parseMeatOutput = (output) => {
  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(output);
  } catch {
    throw new Error('meat returned invalid JSON output.');
  }

  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('meat returned an unexpected JSON shape.');
  }

  const result = /** @type {Record<string, unknown>} */ (parsed);
  if (typeof result.smart_diff !== 'string' || typeof result.elision !== 'string') {
    throw new Error('meat returned an unexpected JSON shape.');
  }

  return {
    elision: result.elision,
    inputTokens: typeof result.input_tokens === 'number' ? result.input_tokens : 0,
    outputTokens: typeof result.output_tokens === 'number' ? result.output_tokens : 0,
    smartDiff: result.smart_diff,
    summary: typeof result.summary === 'string' ? result.summary : '',
  };
};

/**
 * Abridge a unified diff into a "reading diff" by piping it to `meat -json`.
 * @param {string} repoRoot
 * @param {string} diffText
 * @param {string} [timeoutMessage]
 * @param {MeatOptions} [options]
 * @returns {Promise<MeatResult>}
 */
const runMeat = async (repoRoot, diffText, timeoutMessage = 'meat timed out.', options = {}) => {
  const timeoutMs = options.timeoutMs ?? MEAT_TIMEOUT_MS;
  const environment = await getCommandEnvironment();

  return await /** @type {Promise<MeatResult>} */ (
    new Promise((resolve, reject) => {
      let stderr = '';
      /** @type {Error | null} */
      let stdinError = null;
      let stdout = '';
      let finished = false;

      const commandTransport = resolveAgentCommandTransport(options.commandTransport, () =>
        getMeatCommand(options.binaryPath),
      );
      const model = options.model?.trim();
      const meatArgs = ['-json', ...(model ? ['-model', model] : [])];
      const child = commandTransport.spawn(commandTransport.command, meatArgs, {
        cwd: repoRoot,
        env: environment,
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      const timer = setTimeout(() => {
        if (!finished) {
          finished = true;
          child.kill('SIGTERM');
          reject(new Error(timeoutMessage));
        }
      }, timeoutMs);

      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString();
      });
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });
      child.stdin.on('error', (error) => {
        stdinError = error;
      });
      child.on('error', (error) => {
        finished = true;
        clearTimeout(timer);
        reject(getMeatLaunchError(error));
      });
      child.on('close', (code, signal) => {
        if (finished) {
          return;
        }

        finished = true;
        clearTimeout(timer);

        if (code !== 0) {
          const message = oneLine(
            stderr || stdout || stdinError?.message,
            signal ? `meat was terminated by ${signal}.` : `meat exited with code ${code}.`,
          );
          reject(new Error(message));
          return;
        }

        try {
          resolve(parseMeatOutput(stdout));
        } catch (error) {
          reject(error);
        }
      });

      child.stdin.end(diffText, () => {});
    })
  );
};

module.exports = {
  MEAT_NOT_FOUND_CODE,
  MEAT_TIMEOUT_MS,
  getMeatCommand,
  isMeatNotFoundError,
  parseMeatOutput,
  runMeat,
};
