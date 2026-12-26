export type Language = 'typescript' | 'python' | 'javascript';

// Kinds of locators that the user can put in order of preference
export type Strategy = 'testId' | 'label' | 'role' | 'placeholder' | 'text' | 'css';

export interface Locator {
  method: 'getByTestId' | 'getByLabel' | 'getByRole' | 'getByPlaceholder' | 'getByText' | 'locator';
  value: string;
  role?: string;
  exact?: boolean;
  nth?: number;
  // Selector of the part of the page that the class is for
  within?: string;
  // CSS selectors of the iframes around the element, from the outside in
  frames?: string[];
  // CSS selector of an ancestor to search in
  scope?: string;
  // Table row, list item or card to search in, found by role or CSS selector, with the text of one of them as an example
  row?: { role: 'row' | 'listitem' | 'article'; selector?: undefined; text: string } | { selector: string; role?: undefined; text: string };
}

export interface GeneratedLocator {
  // Name of the class member, as written in the generated code
  name: string;
  code: string;
  locator: Locator;
  // Not displayed when the page opens, e.g. because it is in a closed dialog
  hidden?: boolean;
}

export interface GeneratedElement {
  // Position of the element on the page, used to rename or exclude it
  id: number;
  name: string;
  code: string;
  included: boolean;
  hidden: boolean;
  // What the user sees, e.g. "link", to filter by
  kind: string;
  // Only matches by its position or by CSS, so it breaks easily
  fragile: boolean;
}

/** How the page is opened, both here and in the generated test. */
export interface LoadSettings {
  // Allow pages on this computer (localhost)
  allowLocal?: boolean;
  // Allow pages in the internal network
  allowInternal?: boolean;
  // Accept certificates that the browser does not trust, e.g. self-signed ones
  ignoreHTTPSErrors?: boolean;
  // File with a saved login, relative to the project
  storageState?: string;
  // Name of a device that Playwright knows, e.g. "iPhone 15"
  device?: string;
  // Size of the window, e.g. "1280x720"
  viewport?: string;
  // Selector of an element that has to appear before the page is read
  waitFor?: string;
  // Selectors of elements to click on before the page is read, e.g. to open a dialog
  click?: string[];
}

/** What the class contains and how it is written. */
export interface StyleSettings {
  testIdAttribute?: string;
  // Kinds of locators in order of preference. The others follow in the default order.
  prefer?: Strategy[];
  // "typed" adds the kind of element to the names, e.g. signInButton
  naming?: 'plain' | 'typed';
  // Selector of the part of the page that the class is for
  within?: string;
  // Selectors of parts with their own class, by class name
  components?: Record<string, string>;
}

export type PageSettings = LoadSettings & StyleSettings;

/** An element of an existing class, used to recognise it after the page has changed. */
export interface SavedElement {
  name: string;
  included: boolean;
  locator: Locator;
  tag: string;
  type?: string;
  id?: string;
  nameAttribute?: string;
  testId?: string;
  href?: string;
  // Submits a form
  submits?: boolean;
}

/** What the generator knows about a class, saved as .page-objects/<name>.json in the project. */
export interface SavedPage {
  version: 1;
  name: string;
  language: Language;
  url?: string;
  // The class is for a part of several pages and has no goto method
  component?: boolean;
  settings: PageSettings;
  elements: SavedElement[];
  // Hash of the generated part of the class, to notice manual changes
  hash: string;
}

export interface GeneratorOptions {
  // Address that the generated class and example test open
  pageUrl?: string;
  // Names chosen by the user, by element id
  names?: Record<number, string>;
  // Ids of the elements to leave out
  exclude?: number[];
  settings?: PageSettings;
  // Earlier version of the class: its elements keep their names and choices
  previous?: SavedPage;
  // Earlier versions of its components, by name
  previousComponents?: Record<string, SavedPage | undefined>;
  // Names of members that the user added to the class
  reserved?: string[];
  component?: boolean;
}

export interface Changes {
  unchanged: number;
  changed: { name: string; from: string; to: string }[];
  added: { name: string; code: string }[];
  removed: { name: string; code: string }[];
}

export interface ProjectFile {
  path: string;
  content: string;
  kind: 'page' | 'test' | 'component' | 'state' | 'config';
}

export interface LoadedPage {
  html: string;
  // The browser ended up on another page, for example the login
  isRedirected?: boolean;
  warnings: string[];
}

export interface GeneratorResult {
  code: string;
  fileName: string;
  exampleTest: string;
  // Setup guide
  projectStructure: string;
  // A complete Playwright project with the class and the example test
  files: ProjectFile[];
  elementCount: number;
  locatorsGenerated: number;
  locators: GeneratedLocator[];
  // All elements that were found, including those that the user left out
  elements: GeneratedElement[];
  // Parts of the page that other pages usually have as well, and that could get their own class
  parts: { name: string; selector: string; count: number }[];
  // Differences to the earlier version, if there was one
  changes?: Changes;
  warnings: string[];
}

export interface LocatorCheck {
  name: string;
  code: string;
  // Number of elements that the locator matches: 1 is right, anything else is a problem
  count: number;
  hidden?: boolean;
}

/** Result of a locator of an existing class on the real page. */
export interface LiveCheck {
  name: string;
  code: string;
  line: number;
  // "hidden" is not a problem: the element exists, for example in a closed dialog.
  // "skipped": the locator depends on something that is known only when a test runs.
  status: 'ok' | 'hidden' | 'missing' | 'ambiguous' | 'skipped';
  count?: number;
}

export interface PageCheck {
  name: string;
  file: string;
  url?: string;
  // The page could not be checked
  error?: string;
  warnings: string[];
  locators: LiveCheck[];
}

export interface ProjectPage {
  name: string;
  file: string;
  url?: string;
  language: Language;
  component: boolean;
  locators: number;
}

export interface ProjectInfo {
  dir: string;
  pages: ProjectPage[];
  // Saved logins, as paths relative to the project
  logins: string[];
  defaults: PageSettings & { language?: Language };
}
