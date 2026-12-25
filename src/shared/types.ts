export interface GeneratorResult {
  code: string;
  fileName: string;
  exampleTest: string;
  projectStructure: string;
  elementCount: number;
  locatorsGenerated: number;
  warnings: string[];
}
