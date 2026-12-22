// The test-file schema lives in @tat/shared so the CLI and the VS Code extension
// validate files identically. tat-cli/schema.json is kept in sync by tests/schemaSync.test.ts.
export {
  TatFileSchema,
  McpTatFileSchema,
  isMcpTatFile,
  validateTatFile,
  type McpTatFile,
  type TatFile,
  type TatSuite as Suite,
  type TatTest as Test,
} from '@tat/shared';
