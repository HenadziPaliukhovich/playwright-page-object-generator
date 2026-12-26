import type { Language, LoadSettings, ProjectFile, SavedPage } from '../shared/types.js';

export const PROJECT_FOLDER = 'playwright-tests';

/** Folder with a file for each class that says what it was generated from. Updates need it. */
export const STATE_FOLDER = '.page-objects';

/** Lists the files of a new Playwright project that contains the class and its example test. */
export function buildProjectFiles(
  className: string, fileName: string, code: string, exampleTest: string, language: Language, state: SavedPage,
  componentFiles: ProjectFile[]
): ProjectFile[] {
  const pageFile: ProjectFile = { path: `pages/${fileName}`, content: `${code}\n`, kind: state.component ? 'component' : 'page' };
  const stateFile: ProjectFile = {
    path: `${STATE_FOLDER}/${className}.json`, content: serializeState(state), kind: 'state',
  };
  if (state.component) return [pageFile, stateFile];

  if (language === 'python') {
    return [
      pageFile,
      { path: `tests/test_${fileName}`, content: `${exampleTest}\n`, kind: 'test' },
      ...componentFiles,
      stateFile,
      { path: 'requirements.txt', content: 'pytest-playwright>=0.7\n', kind: 'config' },
      { path: 'pytest.ini', content: '[pytest]\npythonpath = .\ntestpaths = tests\n', kind: 'config' },
    ];
  }

  const extension = language === 'typescript' ? 'ts' : 'js';
  const config = [
    language === 'typescript'
      ? `import { defineConfig } from '@playwright/test';`
      : `const { defineConfig } = require('@playwright/test');`,
    ``,
    `${language === 'typescript' ? 'export default' : 'module.exports ='} defineConfig({`,
    `  testDir: './tests',`,
    `  use: {`,
    `    screenshot: 'only-on-failure',`,
    `  },`,
    `});`,
    ``,
  ];
  const manifest = {
    name: PROJECT_FOLDER,
    private: true,
    scripts: { test: 'playwright test' },
    devDependencies: { '@playwright/test': '^1.50.0' },
  };
  return [
    pageFile,
    { path: `tests/${className}.spec.${extension}`, content: `${exampleTest}\n`, kind: 'test' },
    ...componentFiles,
    stateFile,
    { path: `playwright.config.${extension}`, content: config.join('\n'), kind: 'config' },
    { path: 'package.json', content: `${JSON.stringify(manifest, null, 2)}\n`, kind: 'config' },
  ];
}

// One line for each element, so that changes are easy to review
function serializeState({ elements, ...page }: SavedPage): string {
  const lines = elements.map((element) => `\n    ${JSON.stringify(element)}`);
  return `${JSON.stringify(page, null, 2).slice(0, -2)},\n  "elements": [${lines.join(',')}${lines.length > 0 ? '\n  ' : ''}]\n}\n`;
}

/** Explains how to run the example test in a new project or in an existing one. */
export function buildGuide(files: ProjectFile[], language: Language, { storageState }: LoadSettings = {}): string {
  const [pageFile, testFile, ...otherFiles] = files;
  const configFiles = otherFiles.filter(({ kind }) => kind !== 'state');
  const components = otherFiles.filter(({ kind }) => kind === 'component').map(({ path }) => path);
  const isPython = language === 'python';
  const setup = isPython
    ? ['python3 -m venv venv', 'source venv/bin/activate   # Windows: venv\\Scripts\\activate', 'pip install -r requirements.txt', 'playwright install chromium']
    : ['npm install', 'npx playwright install chromium'];
  const run = isPython
    ? ['pytest                     # all tests', `pytest ${testFile.path}`, 'pytest --headed            # with a visible browser']
    : [
        'npx playwright test              # all tests',
        `npx playwright test ${testFile.path.replace(/^tests\/|\.spec\..*$/g, '')}`,
        'npx playwright test --headed     # with a visible browser',
      ];

  return [
    '# Project setup',
    '',
    `Needed on your computer: ${isPython ? 'Python 3.9 or newer' : 'Node.js 20 or newer'}`,
    '',
    '## 1. Get the files',
    '',
    `Click "Download project" and unpack the archive. You get the folder ${PROJECT_FOLDER}:`,
    '',
    ...files.map(({ path }) => `  ${path}`),
    '',
    'Or create the folder yourself: save the "Page Object" and "Test File" tabs under the first two',
    'names, and the other files with the content shown at the end of this guide.',
    '',
    `Already have a Playwright project? Copy only ${[pageFile.path, ...components].join(', ')} and ${testFile.path}`,
    `into it${isPython ? ' (it needs the pytest-playwright package and "pythonpath = ." in pytest.ini)' : ''} and go to step 3.`,
    '',
    '## 2. Install',
    '',
    `Open a terminal in the folder ${PROJECT_FOLDER} and run:`,
    '',
    '```bash',
    ...setup,
    '```',
    '',
    'On Linux, add --with-deps to the last command if the browser does not start.',
    '',
    '## 3. Run the tests',
    '',
    ...(storageState
      ? [
          `The tests start with the login that you saved in ${storageState}. Copy this file into the folder as well,`,
          'and keep it out of version control: whoever has it is logged in as you.',
          '',
        ]
      : []),
    '```bash',
    ...run,
    '```',
    '',
    'The page address is in the goto method of the class.',
    '',
    '## 4. When the page changes',
    '',
    'The files in .page-objects say what each class was generated from. Run these commands in the project:',
    '',
    '```',
    'npx playwright-page-object-generator check     # do the locators still find their elements?',
    'npx playwright-page-object-generator update    # generate the marked part of the classes again',
    '```',
    '',
    `Your own methods are safe: put them below "endregion" in ${pageFile.path}.`,
    '',
    '## Other files',
    ...configFiles.flatMap(({ path, content }) => ['', `${path}:`, '```', content.trimEnd(), '```']),
  ].join('\n');
}
