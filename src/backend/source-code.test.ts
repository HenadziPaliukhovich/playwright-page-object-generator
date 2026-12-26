import { describe, expect, it } from 'vitest';
import type { Language } from '../shared/types.js';
import { generatePageObject } from './generator.js';
import { findOwnMembers, hashOfGeneratedPart, replaceGeneratedPart } from './source-code.js';

const generate = (html: string, language: Language = 'typescript', components?: Record<string, string>) =>
  `${generatePageObject(html, 'LoginPage', language, { settings: { components } }).code}\n`;

const OWN_CODE = {
  typescript: ['  async login(name: string) {\n    await this.fillForm({ email: name });\n  }\n', '}\n'],
  javascript: ['  async login(name) {\n    await this.fillForm({ email: name });\n  }\n', '}\n'],
  python: ['    def login(self, name):\n        self.fill_form(email=name)\n', undefined],
} as const;

describe('generated part of a class', () => {
  it.each(['typescript', 'javascript', 'python'] as const)('is replaced without touching the code of the user in %s', (language) => {
    const [method, end] = OWN_CODE[language];
    const old = generate('<form><input id="email"><button>Go</button></form>', language);
    const position = end ? old.lastIndexOf('// #endregion\n') + '// #endregion\n'.length : old.length;
    const edited = `// or # my notes\n${old.slice(0, position)}\n${method}${old.slice(position)}`;
    const next = generate('<form><input id="email"><input id="code"><button>Go</button></form>', language);

    const updated = replaceGeneratedPart(edited, next);
    expect(updated).toContain('my notes');
    expect(updated).toContain(method);
    expect(updated).toContain('code');
    expect(hashOfGeneratedPart(updated)).toBe(hashOfGeneratedPart(next));
    expect(replaceGeneratedPart(updated, next)).toBe(updated);
    expect(findOwnMembers(updated)).toEqual(['login']);
  });

  it('keeps Windows line endings and "$" in the code', () => {
    const old = generate('<button>A</button>').replace(/\n/g, '\r\n');
    const updated = replaceGeneratedPart(old, generate(`<button>$& $1</button>`));

    expect(updated).toContain(`'$& $1'`);
    expect(updated.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
  });

  it('adds imports of new components once', () => {
    const html = '<header><a href="/a">A</a></header><button>Go</button>';
    const next = generate(html, 'typescript', { HeaderComponent: 'header' });
    const updated = replaceGeneratedPart(`import fs from 'node:fs';\n${generate(html)}`, next);

    expect(updated.match(/import \{ HeaderComponent \}/g)).toHaveLength(1);
    expect(replaceGeneratedPart(updated, next)).toBe(updated);
    const moved = updated.replace(`from './HeaderComponent'`, `from '../parts/HeaderComponent'`);
    expect(replaceGeneratedPart(moved, next)).toBe(moved);
  });

  it.each<[Language, string]>([
    ['typescript', `import {\n  first,\n  second,\n} from './helpers';\n`],
    ['python', 'from helpers import (\n    first,\n    second,\n)\n'],
  ])('adds imports next to those that take several lines in %s', (language, own) => {
    const html = '<header><a href="/a">A</a></header><button>Go</button>';
    const old = generate(html, language);
    const position = old.indexOf('\n', old.indexOf('import')) + 1;
    const updated = replaceGeneratedPart(
      old.slice(0, position) + own + old.slice(position), generate(html, language, { HeaderComponent: 'header' })
    );

    expect(updated).toContain(own);
    expect(updated.match(/^.*import .*HeaderComponent.*$/gm)).toHaveLength(1);
  });

  it('does not end in the text of the page', () => {
    const next = generate('<input placeholder="a\u2028// #endregion"><button>Go</button>');
    expect(replaceGeneratedPart(next, next)).toBe(next);
    expect(replaceGeneratedPart(generate('<button>Go</button>'), next)).toBe(next);
  });

  it('is missing in handwritten classes', () => {
    expect(hashOfGeneratedPart('export class LoginPage {}')).toBeUndefined();
  });
});
