import type { Language } from './types.js';

export const LANGUAGES: readonly Language[] = ['typescript', 'python', 'javascript'];

const RESERVED_KEYWORDS = new Set([
  'abstract', 'arguments', 'await', 'boolean', 'break', 'byte', 'case', 'catch',
  'char', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do',
  'double', 'else', 'enum', 'eval', 'export', 'extends', 'false', 'final',
  'finally', 'float', 'for', 'function', 'goto', 'if', 'implements', 'import',
  'in', 'instanceof', 'int', 'interface', 'let', 'long', 'native', 'new', 'null',
  'package', 'private', 'protected', 'public', 'return', 'short', 'static', 'super',
  'switch', 'synchronized', 'this', 'throw', 'throws', 'transient', 'true', 'try',
  'typeof', 'var', 'void', 'volatile', 'while', 'with', 'yield', 'Page', 'Test',
  'None', 'True', 'False',
]);

/** Returns the reason why a class name cannot be used, or null if it is fine. */
export function validateClassName(className: unknown): string | null {
  if (typeof className !== 'string' || !/^[A-Z][a-zA-Z0-9]*$/.test(className)) {
    return 'Class name must start with a capital letter and contain only letters and numbers';
  }
  if (RESERVED_KEYWORDS.has(className)) {
    return `"${className}" is a reserved keyword. Please choose a different name.`;
  }
  return null;
}

/** Returns the reason why a language cannot be used, or null if it is supported. */
export function validateLanguage(language: unknown): string | null {
  return LANGUAGES.includes(language as Language)
    ? null
    : `Language "${language}" not supported. Use: ${LANGUAGES.join(', ')}`;
}

/** Returns the reason why a page address cannot be used, or null if it is fine. */
export function validatePageUrl(url: unknown): string | null {
  try {
    if (typeof url === 'string' && /^https?:$/.test(new URL(url).protocol)) return null;
  } catch {
    // Same message as for other protocols
  }
  return 'The page address must start with http:// or https://';
}
