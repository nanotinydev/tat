# Changelog

## Unreleased

- **Security:** the bundled validator is now Zod 4.6.7, which is outside the range affected by GHSA-mrhx-c7xc-m3w5. A test file or CLI result with a very large number of invalid entries gets a short report instead of one line per entry

## 2.0.0

- MCP test files (root `mcp` object) appear in Test Explorer and run through the `tat` CLI, with prompts for undefined connection variables. Needs a CLI that supports MCP
- The CLI that the extension starts needs Node.js 22 or later
- The packaged extension no longer contains the source map and development notes

## 0.1.0

- Initial release
- Test Explorer integration with suite and test discovery
- CodeLens "Run Suite" and "Run Test" inline buttons
- JSON Schema validation for `.tat.json` files
- `tat: Validate File` command (no HTTP requests)
- Output channel for raw `tat` CLI output
