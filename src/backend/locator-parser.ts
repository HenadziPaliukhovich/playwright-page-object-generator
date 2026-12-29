import type { FrameLocator, Locator, Page } from 'playwright';
import type { Language } from '../shared/types.js';
import { cssString } from './code.js';

/** Regular expression in the source code of a class. */
interface Pattern { source: string; flags: string }

type Value = string | number | boolean | Pattern | { [option: string]: Value };

interface Step { method: string; args: Value[] }

/** A locator in the source code of a class. */
export interface ParsedLocator {
  name: string;
  line: number;
  code: string;
  steps: Step[];
  // Depends on a parameter such as the text of a row, so it may match several elements
  isOpen: boolean;
  // Why the locator cannot be checked without running a test
  skipped?: string;
}

const LOCATOR_METHODS = new Set([
  'locator', 'frameLocator', 'contentFrame', 'filter', 'nth', 'first', 'last',
  'getByRole', 'getByLabel', 'getByText', 'getByTestId', 'getByPlaceholder', 'getByAltText', 'getByTitle',
]);

// Comments and strings are matched first, so that nothing in them counts as code
const STRINGS = String.raw`"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'`;
const PAGE = String.raw`(?<![\w$])(?:(?:this|self)\s*\.\s*[_#]?)?page\s*\.\s*(?=(?:locator|frame_?[lL]ocator|get_?[bB]y\w+)\s*\()`;
const START = {
  python: new RegExp(String.raw`#[^\n]*|"{3}[^]*?"{3}|'{3}[^]*?'{3}|${STRINGS}|(${PAGE})`, 'g'),
  script: new RegExp(String.raw`//[^\n]*|/\*[^]*?\*/|${STRINGS}|` + '`(?:\\\\[^]|[^`\\\\])*`' + `|(${PAGE})`, 'g'),
};

// Comment that keeps a locator from being checked, on its line or the line before
const IGNORE = 'page-objects-ignore';

const MEMBER = /(?:\bget\s+|\bdef\s+|\bthis\s*\.\s*|\bself\s*\.\s*|\basync\s+|^[ \t]*(?:(?:public|private|protected|readonly|static)\s+)*)([A-Za-z_]\w*)\s*(?::[^=\n]+)?(?:=(?!=)|\([^\n]*?\)[^\n;=.]*(?:\{|:[ \t]*(?:#[^\n]*)?$))/gm;

class Unsupported extends Error {}

/** Finds the locators that a class builds from its page, in generated and in handwritten classes. */
export function parseLocators(source: string, language: Language): ParsedLocator[] {
  const code = source.replace(/\r\n/g, '\n');
  const lines = code.split('\n');
  const members = [...code.matchAll(MEMBER)].map((match) => ({ index: match.index, name: match[1] }))
    .filter(({ name }) => !['if', 'for', 'while', 'switch', 'with', 'catch', 'elif'].includes(name));
  const locators: ParsedLocator[] = [];

  for (const match of code.matchAll(START[language === 'python' ? 'python' : 'script'])) {
    if (!match[1]) continue;
    const start = match.index + match[0].length;
    const reader = new Reader(code, start, language);
    const line = code.slice(0, match.index).split('\n').length;
    const name = members.findLast(({ index }) => index < match.index)?.name ?? `line ${line}`;
    // A comment behind another locator is only for that one
    const first = locators.at(-1)?.line === line - 1 ? line - 1 : Math.max(line - 2, 0);
    let skipped = lines.slice(first, line).some((text) => text.includes(IGNORE)) ? IGNORE : undefined;
    try {
      reader.readChain();
    } catch (error) {
      if (!(error instanceof Unsupported)) throw error;
      skipped ??= error.message;
    }
    const text = code.slice(start, reader.end).replace(/\s*\n\s*/g, '').trim();
    locators.push({ name, line, code: text, steps: reader.steps, isOpen: reader.isOpen, ...(skipped && { skipped }) });
  }
  return locators;
}

/** Address that the goto method of a class opens. */
export function parseUrlOf(source: string): string | undefined {
  return /\bgoto\s*\([^)]*?(['"`])(https?:\/\/.*?)(?<!\\)\1/.exec(source)?.[2].replace(/\\(.)/g, '$1');
}

/** Reads a chain of calls such as getByRole('row').filter({ hasText: rowText }).nth(0). */
class Reader {
  steps: Step[] = [];
  isOpen = false;
  // End of the last call that was read
  end: number;

  constructor(private code: string, private position: number, private language: Language) {
    this.end = position;
  }

  readChain(): void {
    for (;;) {
      const name = this.take(/^\w+/);
      // In Python, "first" and "last" are properties
      if (this.language === 'python' && (name === 'first' || name === 'last')) {
        this.steps.push({ method: name, args: [] });
        this.end = this.position;
      } else {
        const method = this.language === 'python' ? toCamelCase(name) : name;
        if (!LOCATOR_METHODS.has(method)) {
          if (['or', 'or_', 'and', 'and_', 'describe'].includes(name)) throw new Unsupported(`"${name}" is not supported`);
          return;
        }
        const start = this.position;
        try {
          this.steps.push({ method, args: this.readArguments() });
        } catch (error) {
          this.position = start;
          this.skipCall();
          this.end = this.position;
          const text = this.code.slice(start, this.end);
          // The text of the row is a parameter: without the filter, the locator finds the element in all rows
          if (!(error instanceof Unsupported) || method !== 'filter' || !/^\(\s*\{?\s*(hasText|has_text)\b[^,]*\)$/.test(text)) throw error;
          this.isOpen = true;
        }
        this.end = this.position;
      }
      if (!this.accept('.')) return;
    }
  }

  private readArguments(): Value[] {
    this.expect('(');
    const args: Value[] = [];
    const options: Record<string, Value> = {};
    while (!this.accept(')')) {
      const keyword = this.language === 'python' ? this.takeOptional(/^(\w+)\s*=(?!=)/) : undefined;
      if (keyword) options[toCamelCase(keyword.replace(/\s*=$/, ''))] = this.readValue();
      else args.push(this.readValue());
      if (!this.accept(',')) {
        this.expect(')');
        break;
      }
    }
    return Object.keys(options).length > 0 ? [...args, options] : args;
  }

  private readValue(): Value {
    this.skipSpace();
    const char = this.code[this.position];
    if (this.language === 'python') {
      const prefix = this.takeOptional(/^r(?=['"])/);
      if (/['"]/.test(this.code[this.position])) return this.readString(prefix === 'r');
      if (this.takeOptional(/^re\.compile\(/)) {
        const raw = this.takeOptional(/^r(?=['"])/) === 'r';
        const source = this.readString(raw);
        const flags = this.accept(',') ? this.take(/^re\.(I|IGNORECASE)\b/) : '';
        this.expect(')');
        return { source, flags: flags ? 'i' : '' };
      }
    } else {
      if (/['"`]/.test(char)) return this.readString(false);
      if (char === '/') {
        const [text] = /^\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n])+\/[a-z]*/.exec(this.rest()) ?? this.fail();
        this.position += text.length;
        const slash = text.lastIndexOf('/');
        return { source: text.slice(1, slash), flags: text.slice(slash + 1) };
      }
      if (this.accept('{')) {
        const options: Record<string, Value> = {};
        while (!this.accept('}')) {
          const key = this.take(/^\w+/);
          this.expect(':');
          options[key] = this.readValue();
          if (!this.accept(',')) {
            this.expect('}');
            break;
          }
        }
        return options;
      }
    }
    const word = this.takeOptional(/^(-?\d+|true|false|True|False)\b/);
    if (word === undefined) this.fail();
    return /\d/.test(word) ? Number(word) : word.toLowerCase() === 'true';
  }

  private readString(raw: boolean): string {
    this.skipSpace();
    const [text] = /^"(?:\\[^]|[^"\\\n])*"|^'(?:\\[^]|[^'\\\n])*'|^`(?:\\[^]|[^`\\])*`/.exec(this.rest()) ?? this.fail();
    if (text[0] === '`' && /(?<!\\)\$\{/.test(text)) this.fail();
    this.position += text.length;
    const content = text.slice(1, -1);
    if (raw) return content;
    const escapes: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f' };
    return content.replace(/\\(u\{[\da-fA-F]+\}|u[\da-fA-F]{4}|x[\da-fA-F]{2}|[^])/g, (_, escape: string) =>
      escape.length > 1 ? String.fromCodePoint(parseInt(escape.replace(/[ux{}]/g, ''), 16)) : escapes[escape] ?? escape
    );
  }

  // Moves behind the closing bracket of a call that cannot be read
  private skipCall(): void {
    let depth = 0;
    const token = /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|[()]/g;
    token.lastIndex = this.position;
    for (let match = token.exec(this.code); match; match = token.exec(this.code)) {
      if (match[0] === '(') depth++;
      if (match[0] === ')' && --depth === 0) {
        this.position = token.lastIndex;
        return;
      }
    }
    this.position = this.code.length;
  }

  private rest(): string {
    return this.code.slice(this.position, this.position + 5_000);
  }

  private skipSpace(): void {
    this.position += /^(?:\s|\/\/[^\n]*\n|#[^\n]*\n)*/.exec(this.rest())![0].length;
  }

  private takeOptional(pattern: RegExp): string | undefined {
    this.skipSpace();
    const text = pattern.exec(this.rest())?.[0];
    this.position += text?.length ?? 0;
    return text;
  }

  private take(pattern: RegExp): string {
    return this.takeOptional(pattern) ?? this.fail();
  }

  private accept(char: string): boolean {
    this.skipSpace();
    if (this.code[this.position] !== char) return false;
    this.position++;
    return true;
  }

  private expect(char: string): void {
    if (!this.accept(char)) this.fail();
  }

  private fail(): never {
    throw new Unsupported('uses a value that is known only when a test runs');
  }
}

/** Builds the locator on an open page. */
export function toLocator(page: Page, steps: Step[], testIdAttribute: string, includeHidden: boolean): Locator {
  let current: Page | Locator | FrameLocator = page;
  for (const { method, args } of steps) {
    const values = args.map(toPlaywrightValue);
    if (method === 'getByTestId') {
      // The attribute of getByTestId is a global setting of Playwright, but every class can have its own
      const [id] = args;
      current = typeof id === 'string'
        ? current.locator(`[${testIdAttribute}=${cssString(id)}]`)
        : current.locator(`[${testIdAttribute}]`).and((current as Page).getByTestId(values[0] as RegExp));
      continue;
    }
    if (method === 'getByRole' && includeHidden) values[1] = { ...(values[1] as object), includeHidden };
    current = (current as unknown as Record<string, (...args: unknown[]) => Locator>)[method](...values);
  }
  return current as Locator;
}

function toPlaywrightValue(value: Value): unknown {
  if (typeof value !== 'object') return value;
  if ('source' in value && 'flags' in value) return new RegExp(String(value.source), String(value.flags));
  return Object.fromEntries(Object.entries(value).map(([key, option]) => [key, toPlaywrightValue(option)]));
}

function toCamelCase(name: string): string {
  return name.replace(/_([a-z])/g, (_, char: string) => char.toUpperCase());
}
