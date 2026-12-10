// Prints the README threshold table from CONFIG_SCHEMA: npm run docs:thresholds
import { CONFIG_SCHEMA, DEFAULT_CONFIG } from '../src/config';

const lines = ['| Group | Key | Default | Range | What it does |', '|---|---|---|---|---|'];
for (const f of CONFIG_SCHEMA) {
  const def = DEFAULT_CONFIG[f.key];
  const range = f.kind === 'range' ? `${f.min}–${f.max}${f.unit ? ` ${f.unit}` : ''}` : f.kind === 'select' ? f.options.join(' / ') : f.kind;
  lines.push(`| ${f.group} | \`${f.key}\` | ${def === '' ? '(empty)' : String(def)} | ${range} | ${f.help || '—'} |`);
}
console.log(lines.join('\n'));
