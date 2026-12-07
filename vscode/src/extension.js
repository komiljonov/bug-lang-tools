const vscode = require("vscode");
const { check } = require("./checker");

const DELAY_MS = 200;

function activate(context) {
  const collection = vscode.languages.createDiagnosticCollection("buglang");
  const timers = new Map();

  function refresh(document) {
    const diagnostics = check(document.getText()).map((problem) => {
      const diagnostic = new vscode.Diagnostic(
        new vscode.Range(document.positionAt(problem.start), document.positionAt(problem.end)),
        problem.message,
        problem.severity === "error"
          ? vscode.DiagnosticSeverity.Error
          : vscode.DiagnosticSeverity.Warning
      );
      diagnostic.source = "bug-lang";
      return diagnostic;
    });
    collection.set(document.uri, diagnostics);
  }

  function cancel(document) {
    const key = document.uri.toString();
    clearTimeout(timers.get(key));
    timers.delete(key);
  }

  function schedule(document, delay) {
    if (document.languageId !== "buglang") return;
    cancel(document);
    timers.set(
      document.uri.toString(),
      setTimeout(() => {
        cancel(document);
        refresh(document);
      }, delay)
    );
  }

  context.subscriptions.push(
    collection,
    vscode.workspace.onDidOpenTextDocument((document) => schedule(document, 0)),
    vscode.workspace.onDidChangeTextDocument((event) => schedule(event.document, DELAY_MS)),
    // Also fires when a document's language mode changes away from bug-lang.
    vscode.workspace.onDidCloseTextDocument((document) => {
      cancel(document);
      collection.delete(document.uri);
    }),
    { dispose: () => timers.forEach((timer) => clearTimeout(timer)) }
  );
  vscode.workspace.textDocuments.forEach((document) => schedule(document, 0));
}

module.exports = { activate };
