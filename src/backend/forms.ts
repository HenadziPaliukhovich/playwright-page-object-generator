import type { Language, Locator } from '../shared/types.js';
import { camelCase, memberNames, pythonCase, snakeCase } from './code.js';
import { getAttr } from './dom.js';
import type { ElementInfo, Locators } from './generator.js';

export interface FormField {
  // Name of the class member without "Locator", also used as the key of the value
  name: string;
  kind: 'text' | 'checkbox' | 'radio' | 'select' | 'file';
  element: ElementInfo;
}

export interface Form {
  fillName: string;
  fields: FormField[];
  submitName?: string;
  submitButton?: string;
}

// Buttons that close a form in a dialog are often submit buttons too
const CANCEL_TEXT = /^(cancel|close|back|no|отмена|отменить|закрыть|назад|нет)$/i;

type Entry = [name: string, locator: Locator & { element: ElementInfo }];

/** Groups the fields by the form that they belong to. Fields outside of any form count as one if there are several. */
export function findForms(locators: Locators, language: Language, members: string[] = []): Form[] {
  const groups = new Map<unknown, { element?: ElementInfo['node']; entries: Entry[] }>();
  Object.entries(locators).forEach((entry) => {
    const { element, row } = entry[1];
    if (row) return;
    const form = closestForm(element);
    // Every document has its own controls outside of forms
    const key = form ?? element.index;
    const group = groups.get(key) ?? { element: form, entries: [] };
    group.entries.push(entry);
    groups.set(key, group);
  });

  const found = [...groups.values()].flatMap(({ element, entries }) => {
    let fields = entries.flatMap(([name, locator]) => {
      const kind = getFieldKind(locator.element);
      return kind ? [{ name: name.replace(/Locator$/, ''), kind, element: locator.element }] : [];
    });
    // Fields that the page hides next to visible ones are usually not meant for the user yet
    if (fields.some((field) => !field.element.hidden)) {
      fields = fields.filter((field) => !field.element.hidden || field.kind === 'file');
    }
    if (fields.length === 0 || (!element && fields.length < 2)) return [];
    const submits = element ? entries.filter(([, locator]) => isSubmitButton(locator.element)) : [];
    const submitButton = (submits.find(([, { element }]) => !CANCEL_TEXT.test(element.text)) ?? submits[0])?.[0].replace(/Locator$/, '');
    return [{ element, fields, submitButton }];
  });

  const usedNames = new Set([
    ...members.map((name) => (language === 'python' ? snakeCase(name) : name)),
    ...Object.keys(locators).flatMap((name) => memberNames(name.replace(/Locator$/, ''), language)),
  ]);
  const uniqueName = (name: string) => {
    let unique = name;
    for (let i = 2; usedNames.has(language === 'python' ? snakeCase(unique) : unique); i++) unique = name + i;
    usedNames.add(language === 'python' ? snakeCase(unique) : unique);
    return unique;
  };

  return found.map(({ element, fields, submitButton }) => {
    const name = found.length === 1 ? 'Form' : getFormName(element);
    return {
      fillName: uniqueName(`fill${name}`),
      fields,
      ...(submitButton && { submitName: uniqueName(`submit${name}`), submitButton }),
    };
  });
}

export function closestForm(el: ElementInfo): ElementInfo['node'] | undefined {
  const formId = getAttr(el.node, 'form');
  if (formId) {
    const form = el.index.get('landmark')?.values.get('form')?.find(({ node }) => getAttr(node, 'id') === formId);
    if (form) return form.node;
  }
  let node = el.node.parentNode;
  while (node) {
    if (node.nodeName === 'form') return node as ElementInfo['node'];
    node = 'parentNode' in node ? node.parentNode : null;
  }
  return undefined;
}

function getFormName(form: ElementInfo['node'] | undefined): string {
  if (!form) return 'Fields';
  const name = ['id', 'name', 'aria-label'].map((attr) => camelCase(getAttr(form, attr))).find(Boolean) ?? '';
  const words = (name[0]?.toUpperCase() ?? '') + name.slice(1);
  return words.endsWith('Form') ? words : `${words}Form`;
}

function getFieldKind({ node, tag, type }: ElementInfo): FormField['kind'] | undefined {
  if (getAttr(node, 'disabled') !== undefined || getAttr(node, 'readonly') !== undefined) return undefined;
  if (tag === 'textarea') return 'text';
  if (tag === 'select') return 'select';
  if (tag !== 'input' || ['submit', 'button', 'reset', 'image'].includes(type ?? '')) return undefined;
  return type === 'checkbox' || type === 'radio' || type === 'file' ? type : 'text';
}

export function isSubmitButton({ tag, type }: ElementInfo): boolean {
  return tag === 'button' ? (type ?? 'submit') === 'submit' : tag === 'input' && (type === 'submit' || type === 'image');
}

/** Methods that fill all fields of a form at once and submit it. Each one ends with an empty line. */
export function buildFormMethods(forms: Form[], language: Language): string[] {
  return forms.flatMap(({ fillName, fields, submitName, submitButton }) => {
    if (language === 'python') {
      const names = fields.map(({ name }) => pythonCase(name));
      return [
        `    def ${snakeCase(fillName)}(self, *, ${names.map((name) => `${name}=None`).join(', ')}):`,
        ...fields.flatMap(({ kind }, i) => [
          `        if ${names[i]}${kind === 'radio' ? '' : ' is not None'}:`,
          `            self.${names[i]}.${snakeCase(ACTIONS[kind])}(${kind === 'radio' ? '' : names[i]})`,
        ]),
        ``,
        ...(submitName ? [`    def ${snakeCase(submitName)}(self):`, `        self.${pythonCase(submitButton!)}.click()`, ``] : []),
      ];
    }

    const types = fields.map(({ name, kind }) => `${name}?: ${kind === 'checkbox' || kind === 'radio' ? 'boolean' : 'string'};`);
    return [
      ...(language === 'typescript'
        ? [`  async ${fillName}(data: {`, ...types.map((type) => `    ${type}`), `  }) {`]
        : [`  async ${fillName}(data) {`]),
      ...fields.map(({ name, kind }) =>
        kind === 'radio'
          ? `    if (data.${name}) await this.${name}Locator().check();`
          : `    if (data.${name} !== undefined) await this.${name}Locator().${ACTIONS[kind]}(data.${name});`
      ),
      `  }`,
      ``,
      ...(submitName ? [`  async ${submitName}() {`, `    await this.${submitButton}Locator().click();`, `  }`, ``] : []),
    ];
  });
}

const ACTIONS = { text: 'fill', checkbox: 'setChecked', radio: 'check', select: 'selectOption', file: 'setInputFiles' };
