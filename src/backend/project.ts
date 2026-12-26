import type { Language, ProjectFile } from '../shared/types.js';

export const PROJECT_FOLDER = 'playwright-tests';

/** Lists the files of a new Playwright project that contains the class and its example test. */
export function buildProjectFiles(
  className: string, fileName: string, code: string, exampleTest: string, language: Language
): ProjectFile[] {
  const pageFile = { path: `pages/${fileName}`, content: `${code}\n` };
  if (language === 'python') {
    return [
      pageFile,
      { path: `tests/test_${fileName}`, content: `${exampleTest}\n` },
      { path: 'requirements.txt', content: 'pytest-playwright>=0.7\n' },
      { path: 'pytest.ini', content: '[pytest]\npythonpath = .\ntestpaths = tests\n' },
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
    { path: `tests/${className}.spec.${extension}`, content: `${exampleTest}\n` },
    { path: `playwright.config.${extension}`, content: config.join('\n') },
    { path: 'package.json', content: `${JSON.stringify(manifest, null, 2)}\n` },
  ];
}

/** Explains how to run the example test in a new project or in an existing one. */
export function buildGuide(files: ProjectFile[], language: Language): string {
  const [pageFile, testFile, ...configFiles] = files;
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
    `Already have a Playwright project? Copy only ${pageFile.path} and ${testFile.path}`,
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
    '```bash',
    ...run,
    '```',
    '',
    'The page address is in the goto method of the class.',
    '',
    '## Other files',
    ...configFiles.flatMap(({ path, content }) => ['', `${path}:`, '```', content.trimEnd(), '```']),
  ].join('\n');
}
