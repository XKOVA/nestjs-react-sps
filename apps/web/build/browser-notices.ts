import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import type { Plugin } from 'vite';

/**
 * Records the packages actually emitted into browser chunks and their shipped notices.
 * This inventory supplements the locked install-tree license review; it never grants a
 * license exception or infers that a package is absent from a text search of minified code.
 */
export function browserNotices(): Plugin {
  return {
    name: 'starter-browser-notices',
    async generateBundle(_options, bundle) {
      const packages = new Map<string, Set<string>>();
      for (const output of Object.values(bundle)) {
        if (output.type !== 'chunk') continue;
        for (const id of Object.keys(output.modules)) {
          const clean = id
            .replace(/\\/g, '/')
            .replace(/^\0/, '')
            .split('?')[0]!;
          const index = clean.lastIndexOf('/node_modules/');
          if (index < 0) continue;
          const tail = clean.slice(index + '/node_modules/'.length).split('/');
          const name = tail[0]!.startsWith('@')
            ? tail.slice(0, 2).join('/')
            : tail[0]!;
          const root = clean.slice(0, index + '/node_modules/'.length) + name;
          const files = packages.get(root) ?? new Set<string>();
          files.add(clean.slice(root.length + 1));
          packages.set(root, files);
        }
      }
      const inventory = [];
      const notices = [
        'Third-party notices for packages with modules emitted in this browser build.\nThe complete locked dependency tree requires a separate license/distribution review.\n',
      ];
      for (const [root, modules] of [...packages].sort(([a], [b]) =>
        a.localeCompare(b),
      )) {
        const pkg = JSON.parse(await readFile(`${root}/package.json`, 'utf8'));
        const files = (await readdir(root))
          .filter((name) =>
            /^(licen[cs]e|copying|notice)([._-].*)?$/i.test(name),
          )
          .sort();
        const licenseFiles = [];
        notices.push(
          `\n--- ${pkg.name}@${pkg.version} ---\nDeclared license: ${typeof pkg.license === 'string' ? pkg.license : 'MISSING OR NONSTRING METADATA'}\n`,
        );
        for (const name of files) {
          const text = await readFile(`${root}/${name}`, 'utf8');
          licenseFiles.push({
            name,
            sha256: createHash('sha256').update(text).digest('hex'),
          });
          notices.push(`\n${name}\n${text}\n`);
        }
        if (!files.length)
          notices.push(
            'UNRESOLVED: this published package includes no root license/notice file. Review is required.\n',
          );
        inventory.push({
          name: pkg.name,
          version: pkg.version,
          declaredLicense: pkg.license ?? null,
          modules: [...modules].sort(),
          licenseFiles,
        });
      }
      inventory.sort((a, b) =>
        `${a.name}@${a.version}`.localeCompare(`${b.name}@${b.version}`),
      );
      this.emitFile({
        type: 'asset',
        fileName: 'BROWSER_DEPENDENCY_INVENTORY.json',
        source:
          JSON.stringify(
            {
              schemaVersion: 1,
              scope: 'emitted-browser-modules',
              packages: inventory,
            },
            null,
            2,
          ) + '\n',
      });
      this.emitFile({
        type: 'asset',
        fileName: 'THIRD_PARTY_NOTICES.txt',
        source: notices.join('\n'),
      });
    },
  };
}
