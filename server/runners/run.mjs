// Runs one part of a JavaScript solution against one input file.
//
//   node run.mjs SolutionFile InputFile Part AnswerFile
//
// The solution exports part1(input) / part2(input) (ES module `export
// function` or CommonJS `module.exports`); they may be async. The answer is
// written to AnswerFile, so console.log stays debug output.
//
// Exit codes (same for every language): 0 answer found, 2 no answer
// (null/undefined), 3 part not defined, 4 exception, 5 could not load.
import { readFileSync, writeFileSync, mkdtempSync, copyFileSync, rmSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [solution, inputFile, part, answerFile] = process.argv.slice(2);

let mod;
try {
  mod = await import(pathToFileURL(solution).href);
} catch (e) {
  // A SyntaxError thrown by import() has no location: get it from
  // `node --check` on a .mjs copy (plain .js isn't checked as a module).
  if (e instanceof SyntaxError) {
    const dir = mkdtempSync(join(tmpdir(), 'aoc-check-'));
    const copy = join(dir, 'solution.mjs');
    copyFileSync(solution, copy);
    const check = spawnSync(process.execPath, ['--check', copy], { encoding: 'utf8' });
    rmSync(dir, { recursive: true, force: true });
    if (check.status !== 0 && check.stderr) {
      console.error(check.stderr.replaceAll(copy, solution).replace(/\n\s+at checkSyntax[\s\S]*$/, '').trim());
      process.exit(5);
    }
  }
  console.error(e?.stack ?? String(e));
  process.exit(5);
}
const fn = mod[part] ?? mod.default?.[part];
if (typeof fn !== 'function') {
  console.error(`${part} is not defined (export function ${part}(input) { … })`);
  process.exit(3);
}

const input = readFileSync(inputFile, 'utf8');
const t0 = performance.now();
let answer;
try {
  answer = await fn(input);
} catch (e) {
  console.error(e?.stack ?? String(e));
  process.exit(4);
}
const secs = (performance.now() - t0) / 1000;
if (answer === undefined || answer === null) {
  console.error(`${part} returned ${answer}`);
  process.exit(2);
}
console.error(`\n% ${part}: ${secs.toFixed(3)} s`);
writeFileSync(answerFile, String(answer));
