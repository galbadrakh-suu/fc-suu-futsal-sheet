import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const [sourcePath, outputPath] = process.argv.slice(2);
const repo = fileURLToPath(new URL('../../', import.meta.url));
const output = outputPath && resolve(outputPath);
const inside = output && relative(repo, output);
if (!sourcePath || !output || !(inside === '..' || inside.startsWith('..'+sep) || isAbsolute(inside))) {
    throw new Error('Provide the audited V3.1 source and an output outside the repository.');
}
const source = await readFile(sourcePath, 'utf8');
if (createHash('sha256').update(source).digest('hex') !== 'ac8a571831efeb5d16ff5ec58c5948299eb4f1a29f01d50bdb48aa974d03e792') {
    throw new Error('Expected audited V3.1 source.');
}
const operation = (await readFile(new URL('../match-operation.mjs', import.meta.url), 'utf8'))
    .replace(/^export function /gm, 'function ');
const adapter = await readFile(new URL('./adapter.gs', import.meta.url), 'utf8');
await writeFile(output, `${operation}
const devNativeDate_ = Date;
function legacyDomain_(record, at) {
  const Date = class extends devNativeDate_ { static now() { return at; } };
${source}
  ss_ = () => ({getSheetByName: () => ({})});
  readRow_ = () => ({matches: [clone_(record.match)], revision: record.revision});
  persistLeagueV51_ = (_ss, _sheet, saved) => ({ok: true, data: saved});
  return {checkMatchPermission_, normalizeMatchV51_, mergeValue_, validateState_, timerAction_, canonical_, equal_, clone_};
}
${adapter}
`, { flag:'wx', mode:0o600 });
