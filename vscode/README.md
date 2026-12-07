# Bug-lang for VS Code

Support for [bug-lang](https://github.com/UzStack/bug-lang) `.bug` files:

- Syntax highlighting, bracket matching and `//` comment toggling
- Syntax errors shown as you type, with no bug-lang install needed

**Errors** mark code the interpreter refuses to run. **Warnings** mark code it runs but silently changes, such as `x = ;` or single-quoted strings.

Like the interpreter, the checker stops at the first error. It checks syntax only: undefined variables and missing imports are not reported.

## Install

Requires Node.js. From this folder:

```bash
npm run package
code --install-extension bug-lang-tools-0.1.0.vsix
```

Then reload VS Code.

## Development

Open this folder in VS Code and press `F5` to try the extension, or run `npm test` to test the checker.

`src/checker.js` follows the rules of bug-lang's `internal/lexar` and `internal/parser`. When the language syntax changes, update it too.
