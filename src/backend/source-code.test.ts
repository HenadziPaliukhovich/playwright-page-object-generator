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

  it('is missing in handwritten classes', () => {
    expect(hashOfGeneratedPart('export class LoginPage {}')).toBeUndefined();
  });
});
