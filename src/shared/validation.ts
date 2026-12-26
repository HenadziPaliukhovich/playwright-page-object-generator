import type { Language, PageSettings, Strategy } from './types.js';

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

export const STRATEGIES: readonly Strategy[] = ['testId', 'label', 'role', 'placeholder', 'text', 'css'];

const isText = (value: unknown) => typeof value === 'string' && value.trim() !== '' && value.length <= 1_000;

const SETTINGS: Record<keyof PageSettings, [isValid: (value: unknown) => boolean, expected: string]> = {
  allowLocal: [(value) => typeof value === 'boolean', 'true or false'],
  allowInternal: [(value) => typeof value === 'boolean', 'true or false'],
  ignoreHTTPSErrors: [(value) => typeof value === 'boolean', 'true or false'],
  storageState: [isText, 'the path of a file with a saved login'],
  device: [isText, 'the name of a device, e.g. "iPhone 15"'],
  viewport: [(value) => typeof value === 'string' && /^[1-9]\d{2,3}x[1-9]\d{2,3}$/.test(value), 'a size such as "1280x720"'],
  waitFor: [isText, 'a selector'],
  click: [(value) => Array.isArray(value) && value.length <= 20 && value.every(isText), 'a list of selectors'],
  testIdAttribute: [(value) => typeof value === 'string' && /^[a-zA-Z_][\w.-]*$/.test(value), 'the name of an attribute, e.g. "data-qa"'],
  prefer: [(value) => Array.isArray(value) && value.every((item) => STRATEGIES.includes(item)), `a list of ${STRATEGIES.join(', ')}`],
  naming: [(value) => value === 'plain' || value === 'typed', '"plain" or "typed"'],
  within: [isText, 'a selector'],
  components: [
    (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
      && Object.entries(value).every(([name, selector]) => !validateClassName(name) && isText(selector)),
    'an object with a selector for each class name, e.g. { "HeaderComponent": "header" }',
  ],
};

/** Returns the reason why the settings cannot be used, or null if they are fine. */
export function validateSettings(settings: unknown): string | null {
  if (typeof settings !== 'object' || settings === null || Array.isArray(settings)) return 'The settings must be an object';
  for (const [name, value] of Object.entries(settings)) {
    if (!Object.hasOwn(SETTINGS, name)) return `Unknown setting "${name}". Known settings: ${Object.keys(SETTINGS).join(', ')}`;
    const [isValid, expected] = SETTINGS[name as keyof PageSettings];
    if (value !== undefined && !isValid(value)) return `"${name}" must be ${expected}`;
  }
  return null;
}

/** Returns the reason why a page address cannot be used, or null if it is fine. */
export function validatePageUrl(url: unknown): string | null {
  try {
    if (typeof url === 'string' && /^https?:$/.test(new URL(url).protocol)) {
      return new URL(url).password ? 'The page address must not contain a password, because it becomes part of the generated code' : null;
    }
  } catch {
    // Same message as for other protocols
  }
  return 'The page address must start with http:// or https://';
}
