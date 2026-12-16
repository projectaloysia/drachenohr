import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { keyPattern, nonce } from '../extension/protocol.js';

const directory = join(homedir(), '.drachenohr');
const file = join(directory, 'pairing-key');

export async function readKey() {
  const value = (await readFile(file, 'utf8')).trim();
  if (!keyPattern.test(value)) throw new Error('Invalid pairing key');
  return value;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  try {
    await writeFile(file, nonce(), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  console.log('Paste only into the local Drachenohr popup. Keep private.\n' + await readKey());
}
