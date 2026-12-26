import { createHash } from 'node:crypto';
import { REGION_END, REGION_START } from './code.js';

// The lines between the comments that mark the generated part of a class, with these comments
const REGION = new RegExp(`^[ \\t]*(?://|#)[ \\t]*#?${REGION_START}[^]*?^[ \\t]*(?://|#)[ \\t]*#?${REGION_END}[^\\n]*$`, 'm');

/** Hash of the generated part of a class, or undefined if the class does not have one. */
export function hashOfGeneratedPart(source: string): string | undefined {
  const part = REGION.exec(source.replace(/\r\n/g, '\n'))?.[0];
  return part && createHash('sha256').update(part).digest('hex');
}

/** Whether a line of a class is in its generated part. The first line has the number 1. */
export function generatedPartOf(source: string): (line: number) => boolean {
  const code = source.replace(/\r\n/g, '\n');
  const match = REGION.exec(code);
  if (!match) return () => false;
  const first = code.slice(0, match.index).split('\n').length;
  const last = first + match[0].split('\n').length - 1;
  return (line) => line >= first && line <= last;
}

/** Replaces the generated part of an existing class and keeps everything else. */
export function replaceGeneratedPart(existing: string, generated: string): string {
  const source = existing.replace(/\r\n/g, '\n');
  const part = REGION.exec(generated)![0];
  let result = source.replace(REGION, () => part);

  // The new part may need components that the class did not have
  const existingImports = findImports(source);
  const missing = findImports(generated).filter((line) => !existingImports.includes(line) && !imports(existingImports, line));
  if (missing.length > 0) {
    const last = existingImports.at(-1);
    result = last === undefined
      ? `${missing.join('\n')}\n\n${result}`
      : result.replace(last, () => [last, ...missing].join('\n'));
  }
  return existing.includes('\r\n') ? result.replace(/\n/g, '\r\n') : result;
}

// Import statements at the start of a line. The names can take several lines.
function findImports(source: string): string[] {
  return source.match(/^(?:import\b[^\n{]*(?:\{[^}]*\})?.*|from \S+ import (?:\([^)]*\))?.*|const .* = require\(.*)$/gm) ?? [];
}

// Whether the same names are imported in another way, for example from another folder
function imports(existingImports: string[], line: string): boolean {
  const names = [...line.replace(/^from \S+|(from|require)\b.*$/g, '').matchAll(/\w+/g)]
    .map(([name]) => name).filter((name) => !['import', 'type', 'const'].includes(name));
  const existing = existingImports.join('\n');
  return names.every((name) => new RegExp(`\\b${name}\\b`).test(existing));
}

/** Names of the members that the user added to a class outside of the generated part. */
export function findOwnMembers(source: string): string[] {
  return findMembers(source, (code) => code.replace(REGION, ''));
}

/** Names of the members in the generated part of a class. */
export function findGeneratedMembers(source: string): string[] {
  return findMembers(source, (code) => REGION.exec(code)?.[0] ?? '');
}

function findMembers(source: string, select: (code: string) => string): string[] {
  const code = source.replace(/\r\n/g, '\n');
  const indent = /^[ \t]*/.exec(REGION.exec(code)?.[0] ?? '')![0];
  // Only lines with the indentation of the members, because deeper ones belong to methods
  const member = new RegExp(
    `^${indent}(?:(?:public|protected|private|static|readonly|async|override|get|set|def)\\s+)*([A-Za-z_]\\w*)\\s*[=:?(!;]`, 'gm'
  );
  return [...new Set([...select(code).matchAll(member)].map((match) => match[1]))]
    .filter((name) => name !== 'constructor' && name !== '__init__');
}
