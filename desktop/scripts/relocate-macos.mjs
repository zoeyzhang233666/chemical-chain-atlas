// A build prefix is still present on CI while the DMG is tested. Ensure dyld
// resolves all PostgreSQL dependencies inside the bundle on other machines.
import {execFileSync} from 'node:child_process';
import {existsSync, lstatSync, readdirSync, realpathSync} from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const run = (cmd, ...args) => execFileSync('/usr/bin/' + cmd, args, {encoding:'utf8'});
function links(file) {
  return run('otool', '-L', file).split('\n').slice(1)
    .map(s => s.trim().split(' (compatibility version')[0]).filter(Boolean);
}

export function relocateMac(root, checkOnly = false) {
  if (process.platform !== 'darwin') return;
  const base = realpathSync(root);
  let changed = 0;
  let checked = 0;
  for (const dir of ['bin', 'lib']) {
    const parent = path.join(base, dir);
    for (const name of readdirSync(parent)) {
      const file = path.join(parent, name);
      if (!lstatSync(file).isFile() || (dir === 'lib' && !/\.(dylib|so)$/.test(name))) continue;
      const deps = links(file);
      const edits = [];
      for (const old of deps) {
        if (old.startsWith('/usr/lib/') || old.startsWith('/System/Library/')) continue;
        const lib = path.basename(old);
        const local = path.join(base, 'lib', lib);
        if (!existsSync(local) || !realpathSync(local).startsWith(base + '/lib/')) {
          throw Error('Missing bundled dependency in ' + name + ': ' + old);
        }
        // A dylib's own LC_ID_DYLIB is also printed by otool -L.
        const self = file === local;
        const target = self ? '@rpath/' + lib : '@loader_path/' + path.relative(parent, local);
        if (old === target) continue;
        if (checkOnly) throw Error('Non-relocatable install name in ' + name + ': ' + old);
        if (self) edits.push('-id', target);
        else edits.push('-change', old, target);
      }
      if (edits.length) {
        run('install_name_tool', ...edits, file);
        run('codesign', '--force', '--sign', '-', '--timestamp=none', file);
        changed++;
      }
      checked++;
    }
  }
  if (!checked || !existsSync(path.join(base, 'bin/initdb'))) throw Error('PostgreSQL tools not found');
  console.log('PostgreSQL macOS native files checked:', checked, 'updated:', changed);
  if (changed) relocateMac(base, true);
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  relocateMac(process.argv[2] || 'postgres-runtime', process.argv.includes('--check'));
}
