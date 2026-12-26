export type Language = 'typescript' | 'python' | 'javascript';

export interface Locator {
  method: 'getByTestId' | 'getByLabel' | 'getByRole' | 'getByPlaceholder' | 'getByText' | 'locator';
  value: string;
  role?: string;
  exact?: boolean;
  nth?: number;
  // CSS selectors of the iframes around the element, from the outside in
  frames?: string[];
  // CSS selector of an ancestor to search in
  scope?: string;
  // Table row or list item to search in, with the text of the first one as an example
  row?: { role: 'row' | 'listitem'; text: string };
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
}

export interface GeneratorOptions {
  // Address that the generated class and example test open
  pageUrl?: string;
  // Names chosen by the user, by element id
  names?: Record<number, string>;
  // Ids of the elements to leave out
  exclude?: number[];
}

export interface ProjectFile {
  path: string;
  content: string;
}

export interface LoadedPage {
  html: string;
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
  warnings: string[];
}

export interface LocatorCheck {
  name: string;
  code: string;
  // Number of elements that the locator matches: 1 is right, anything else is a problem
  count: number;
  hidden?: boolean;
}
