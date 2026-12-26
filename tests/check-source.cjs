const ts = require('typescript');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const program = ts.createProgram(['app.js'], {
  allowJs: true, checkJs: true, noEmit: true, target: ts.ScriptTarget.ES2022,
  types: [], skipLibCheck: true,
  module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler
});
// Check unresolved names now; migrate UI DOM types incrementally.
const diagnostics = [...program.getSyntacticDiagnostics(), ...program.getSemanticDiagnostics().filter(d => [2304,2552,2454,2451].includes(d.code))];
if (diagnostics.length) {
  console.error(ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCanonicalFileName: f => f, getCurrentDirectory: () => process.cwd(), getNewLine: () => '\n'
  })); process.exitCode = 1;
}

// Static DOM references in the browser entry and UI controllers must exist in
// the document. Querying them is legal JS even when the element is missing.
const ids = new Set();
for (const [,id] of fs.readFileSync('index.html', 'utf8').matchAll(/\sid="([^"]+)"/g)) {
  assert.ok(!ids.has(id), 'Duplicate id #' + id);
  ids.add(id);
}
for (const source of program.getSourceFiles()) {
  if (source.isDeclarationFile) continue;
  for (const [,id] of source.text.matchAll(/(?:\$\(|document\.querySelector\(['"]#|document\.getElementById\()['"]?([\w-]+)['"]\)/g)) {
    assert.ok(ids.has(id), source.fileName + ' references a missing element #' + id);
  }
}
if (!diagnostics.length) console.log('Source syntax, identifiers and static DOM references passed.');
