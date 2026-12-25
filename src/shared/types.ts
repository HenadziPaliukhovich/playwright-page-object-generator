export type Language = 'typescript' | 'python' | 'javascript';

export interface Locator {
  method: 'getByTestId' | 'getByLabel' | 'getByRole' | 'getByPlaceholder' | 'getByText' | 'locator';
  value: string;
  role?: string;
  exact?: boolean;
  nth?: number;
}

export interface GeneratedLocator {
  // Name of the class member, as written in the generated code
  name: string;
  code: string;
  locator: Locator;
}

export interface GeneratorResult {
  code: string;
  fileName: string;
  exampleTest: string;
  projectStructure: string;
  elementCount: number;
  locatorsGenerated: number;
  locators: GeneratedLocator[];
  warnings: string[];
}

export interface LocatorCheck {
  name: string;
  code: string;
  // Number of elements that the locator matches: 1 is right, anything else is a problem
  count: number;
}
