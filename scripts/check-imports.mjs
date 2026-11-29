import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve, relative } from 'node:path';
import ts from 'typescript';

const root = resolve('apps/api/src');
const files = readdirSync(root, { recursive: true }).filter((name) => name.endsWith('.ts'));
const graph = new Map();
const moduleName = (name) => /^modules\/([^/]+)\//.exec(name)?.[1];
const layer = (name) => /^modules\/[^/]+\/([^/]+)\//.exec(name)?.[1];

for (const name of files) {
  const dependencies = [];
  graph.set(name, dependencies);
  const source = ts.preProcessFile(readFileSync(resolve(root, name), 'utf8'));
  for (const entry of source.importedFiles) {
    const specifier = entry.fileName;
    const local = specifier.startsWith('.');
    const target = local ? relative(root, resolve(root, dirname(name), specifier)).replace(/\.js$/, '.ts') : specifier;
    const sameModule = local && moduleName(name) === moduleName(target) && Boolean(moduleName(name));
    const publicModule = local && /^modules\/[^/]+\/public\.ts$/.test(target);
    const from = layer(name);
    const to = local ? layer(target) : undefined;

    if ((from === 'domain' && !(sameModule && to === 'domain')) ||
        (from === 'application' && !(publicModule && !sameModule || sameModule && ['domain', 'application'].includes(to))) ||
        (local && moduleName(name) && moduleName(target) && !sameModule && !publicModule)) {
      throw new Error(`Invalid dependency: ${name} → ${specifier}`);
    }
    if (local && files.includes(target)) dependencies.push(target);
  }
}

const visiting = new Set();
const visited = new Set();
function visit(name) {
  if (visiting.has(name)) throw new Error(`Circular import: ${name}`);
  if (visited.has(name)) return;
  visiting.add(name);
  for (const dependency of graph.get(name)) visit(dependency);
  visiting.delete(name);
  visited.add(name);
}
for (const name of files) visit(name);
console.log('API import boundaries passed');

