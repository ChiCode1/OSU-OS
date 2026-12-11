// Bundles the engine, lab presets, the Learn framework, every chapter, the game and the UI into one
// self-contained HTML page: dist/osu-os.html
//
// Chapters: every src/chapters/*.js file is included automatically, in file-name order, except files
// starting with "_" (the template). Each chapter is wrapped in its own block scope so its top-level
// names cannot clash with another chapter's.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';

const strip = (src) => src.replace(/^import .*$/gm, '').replace(/^export \{[^}]*\};?\s*$/gm, '').replace(/^export (const|function|let|class) /gm, '$1 ');
const chapterFiles = readdirSync('src/chapters').filter((f) => f.endsWith('.js') && !f.startsWith('_')).sort();
const simFiles = readdirSync('src/sim').filter((f) => f.endsWith('.js')).sort().map((f) => `src/sim/${f}`); // pure engines, shared by chapters
const parts = [
  ...['src/engine.js', ...simFiles, 'src/levels.js', 'src/glossary.js', 'src/videos.js', 'src/learn-core.js'].map((f) => `// ---- ${f}\n${strip(readFileSync(f, 'utf8'))}`),
  ...chapterFiles.map((f) => `// ---- src/chapters/${f}\n{\n${strip(readFileSync(`src/chapters/${f}`, 'utf8'))}\n}`),
  `// ---- src/game.js\n${strip(readFileSync('src/game.js', 'utf8'))}`,
  `// ---- src/game-mem.js\n${strip(readFileSync('src/game-mem.js', 'utf8'))}`,
  `// ---- src/game-lock.js\n${strip(readFileSync('src/game-lock.js', 'utf8'))}`,
  `// ---- src/game-kernel.js\n${strip(readFileSync('src/game-kernel.js', 'utf8'))}`,
  `// ---- src/game-rail.js\n${strip(readFileSync('src/game-rail.js', 'utf8'))}`,
  `// ---- src/practice.js\n${strip(readFileSync('src/practice.js', 'utf8'))}`,
  `// ---- src/app.js\n${strip(readFileSync('src/app.js', 'utf8'))}`,
];
// Optional university logo. Only add one after written approval from OSU's Office of Trademarks and
// Licensing (see brand/README.md). If brand/logo.svg or brand/logo.png exists, it is embedded in the header.
const logoFile = ['brand/logo.svg', 'brand/logo.png'].find((f) => existsSync(f));
const logoTag = logoFile
  ? `<img class="brand-logo" alt="Oklahoma State University" src="data:${logoFile.endsWith('.svg') ? 'image/svg+xml' : 'image/png'};base64,${readFileSync(logoFile).toString('base64')}">`
  : '';
const page = readFileSync('src/template.html', 'utf8')
  .replace('<!--__LOGO__-->', () => logoTag)
  .replace('/*__BUNDLE__*/', () => `(() => {\n'use strict';\n${parts.join('\n')}\n})();`);
mkdirSync('dist', { recursive: true });
writeFileSync('dist/osu-os.html', page);
console.log(`dist/osu-os.html  ${(page.length / 1024).toFixed(1)} KB  (chapters: ${chapterFiles.join(', ')})${logoFile ? `  logo: ${logoFile}` : ''}`);
