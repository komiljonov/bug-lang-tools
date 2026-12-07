// Syntax checker for bug-lang. Mirrors internal/lexar/lexar.go and
// internal/parser/parser.go in UzStack/bug-lang, including their quirks:
//   error   = the interpreter refuses to run the file
//   warning = the interpreter runs it, but silently ignores or reinterprets it
// Like the interpreter, checking stops at the first error.
// Imported files are not opened.

const KEYWORDS = new Set([
  "var", "const", "func", "return", "if", "elseif", "else", "for", "continue",
  "break", "class", "new", "import", "as", "try", "catch",
]);
const PUNCTUATION = ":;,(){}[]";
const WORD = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const FLOAT = /^[0-9]+(\.[0-9]*)?$/;
const ESCAPE = /\\(?:[abfnrtv\\"]|x[0-9a-fA-F]{2}|[0-3][0-7]{2}|u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8}))/y;

class SyntaxProblem extends Error {
  constructor(message, start, end) {
    super(message);
    this.start = start;
    this.end = end;
  }
}

// Returns the [start, end) of the first thing Go's strconv.Unquote rejects.
function findBadEscape(content) {
  for (let i = 0; i < content.length; ) {
    if (content[i] === '"') return [i, i + 1];
    if (content[i] !== "\\") {
      i++;
      continue;
    }
    ESCAPE.lastIndex = i;
    const match = ESCAPE.exec(content);
    const code = match && parseInt(match[1] || match[2] || "0", 16);
    if (!match || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
      return [i, i + (match ? match[0].length : 2)];
    }
    i += match[0].length;
  }
  return null;
}

// Token types: number, string, identifier, operator, eof; keywords and
// punctuation use their own text as the type.
function tokenize(code, warn) {
  const tokens = [];
  let index = 0;
  let word = "";
  let wordStart = 0;
  let ignoredStart = -1;

  const push = (type, value, start, end) => tokens.push({ type, value, start, end });

  function flushIgnored(end) {
    if (ignoredStart < 0) return;
    const text = code.slice(ignoredStart, end);
    const hint = text.includes("'") ? " Strings must use double quotes." : "";
    warn(`'${text}' is not valid in bug-lang and is ignored.${hint}`, ignoredStart, end);
    ignoredStart = -1;
  }

  function flushWord() {
    if (!word) return;
    const end = wordStart + word.length;
    if (WORD.test(word)) {
      push(KEYWORDS.has(word) ? word : "identifier", word, wordStart, end);
    } else if (FLOAT.test(word)) {
      push("number", word, wordStart, end);
    } else {
      warn(`'${word}' is not a valid number or name and is ignored.`, wordStart, end);
    }
    word = "";
  }

  function readString(start) {
    while (index < code.length && (code[index] !== '"' || code[index - 1] === "\\")) index++;
    const content = code.slice(start + 1, index);
    const newline = content.indexOf("\n");
    const firstLine = newline < 0 ? content : content.slice(0, newline).replace(/\r$/, "");
    const bad = findBadEscape(firstLine);
    if (bad && firstLine[bad[0]] === '"') {
      // The lexer takes any quote after a backslash as escaped, even in "\\".
      throw new SyntaxProblem(
        "bug-lang does not support '\\\\' right before a closing quote.",
        start,
        start + 1 + bad[1]
      );
    }
    if (newline >= 0 || index >= code.length) {
      throw new SyntaxProblem("Unterminated string.", start, start + 1 + firstLine.length);
    }
    if (bad) {
      const [from, to] = bad;
      throw new SyntaxProblem(
        `Invalid escape sequence '${content.slice(from, to)}' in string.`,
        start + 1 + from,
        start + 1 + to
      );
    }
    index++;
    push("string", content, start, index);
  }

  while (index < code.length) {
    const start = index;
    const char = code[index++];
    const isDigit = char >= "0" && char <= "9";

    if (
      (isDigit && !word.includes(".")) ||
      ((isDigit || char === ".") && FLOAT.test(word)) ||
      WORD.test(char)
    ) {
      flushIgnored(start);
      if (!word) wordStart = start;
      word += char;
      continue;
    }

    flushWord();
    const known = /[\s:;,(){}[\].+\-/*%=<>!&|"]/.test(char);
    if (known) flushIgnored(start);

    if (char === '"') {
      readString(start);
    } else if (char === "/" && code[index] === "/") {
      while (index < code.length && code[index] !== "\n") index++;
    } else if ("+-/*%".includes(char)) {
      push("operator", char, start, index);
    } else if (PUNCTUATION.includes(char) || char === ".") {
      push(char, char, start, index);
    } else if ("=<>!&|".includes(char)) {
      if (index < code.length && "&|=".includes(code[index])) index++;
      const value = code.slice(start, index);
      push(value === "=" ? "=" : "operator", value, start, index);
    } else if (!known && ignoredStart < 0) {
      ignoredStart = start;
    }
  }
  flushWord();
  flushIgnored(code.length);

  // Problems at the end of the file are shown on the last token.
  const last = tokens[tokens.length - 1];
  push("eof", "", last ? last.start : 0, last ? last.end : 0);
  return tokens;
}

// The parse methods return what kind of expression they read: "identifier",
// "assignment", "string" or "other". Nothing else about the AST is needed.
class Parser {
  constructor(tokens, warn) {
    this.tokens = tokens;
    this.warn = warn;
    this.index = 0;
    this.emptyAllowedAt = -1;
  }

  at() {
    return this.tokens[this.index];
  }

  is(type) {
    return this.at().type === type;
  }

  valueIn(...values) {
    return values.includes(this.at().value);
  }

  next() {
    if (this.is("eof")) this.fail("Unexpected end of file.");
    return this.tokens[this.index++];
  }

  skip(type) {
    if (!this.is(type)) return false;
    this.index++;
    return true;
  }

  fail(message, token = this.at()) {
    throw new SyntaxProblem(message, token.start, token.end);
  }

  describe() {
    const token = this.at();
    if (token.type === "eof") return "end of file";
    return token.type === "string" ? "a string" : `'${token.value}'`;
  }

  expect(type, context) {
    if (!this.is(type)) {
      const wanted = type === "identifier" ? "a name" : `'${type}'`;
      this.fail(`Expected ${wanted} ${context}, but found ${this.describe()}.`);
    }
    return this.next();
  }

  // Reads items up to the closing bracket.
  until(close, open, readItem) {
    while (!this.is(close)) {
      if (this.is("eof")) this.fail(`'${open.value}' is never closed.`, open);
      readItem();
    }
    this.next();
  }

  program() {
    while (!this.is("eof")) this.statement();
  }

  statement() {
    switch (this.at().type) {
      case "var":
        this.next();
        this.expect("identifier", "after 'var'");
        this.expect("=", "after the variable name");
        this.assignment();
        this.skip(";");
        return;
      case "func":
        this.next();
        this.functionDeclaration();
        return;
      case "if":
        return this.ifStatement();
      case "for":
        this.next();
        this.condition("for");
        return this.body("after the 'for' condition");
      case "return":
        this.next();
        if (this.is("}") || this.is("eof")) {
          this.fail("'return' needs a value or a ';'.", this.tokens[this.index - 1]);
        }
        this.emptyAllowedAt = this.index;
        this.assignment();
        return;
      case "class":
        return this.classDeclaration();
      case "import":
        return this.importStatement();
      case "try":
        return this.tryStatement();
      case "break":
      case "continue":
        this.next();
        this.skip(";");
        return;
      default:
        this.emptyAllowedAt = this.index;
        this.assignment();
    }
  }

  condition(keyword) {
    this.expect("(", `after '${keyword}'`);
    this.logical();
    this.expect(")", `after the '${keyword}' condition`);
  }

  body(context) {
    const open = this.expect("{", context);
    this.until("}", open, () => this.statement());
  }

  ifStatement() {
    this.next();
    this.condition("if");
    this.body("after the 'if' condition");
    while (this.skip("elseif")) {
      this.condition("elseif");
      this.body("after the 'elseif' condition");
    }
    if (this.skip("else")) {
      if (this.is("if")) this.fail("Use 'elseif' instead of 'else if'.");
      this.body("after 'else'");
    }
  }

  tryStatement() {
    this.next();
    this.body("after 'try'");
    if (!this.skip("catch")) return;
    if (this.skip("(")) {
      this.skip("identifier");
      this.expect(")", "after the 'catch' variable");
    }
    this.body("after 'catch'");
  }

  classDeclaration() {
    this.next();
    this.expect("identifier", "after 'class'");
    this.args("after the class name");
    const open = this.expect("{", "to start the class body");
    this.until("}", open, () => {
      const keyword = this.next();
      if (keyword.type !== "func") {
        // The interpreter skips this token without looking at it.
        if (!this.is("identifier")) {
          this.fail("Only 'func' methods are allowed inside a class.", keyword);
        }
        this.warn("Expected 'func' here.", keyword.start, keyword.end);
      }
      this.functionDeclaration();
    });
  }

  functionDeclaration() {
    this.expect("identifier", "after 'func'");
    this.functionRest("after the function name");
  }

  functionRest(context) {
    for (const { kind, token } of this.args(context)) {
      if (kind !== "identifier" && kind !== "assignment") {
        this.fail("A function parameter must be a name, or a name with a default value.", token);
      }
    }
    this.body("to start the function body");
  }

  importStatement() {
    this.next();
    const path = this.at();
    if (this.assignment() !== "string") this.fail("The import path must be a string.", path);
    if (this.skip("as")) this.next();
  }

  args(context) {
    const args = [];
    const read = () => {
      const token = this.at();
      args.push({ kind: this.assignment(), token });
    };
    this.expect("(", context);
    if (!this.is(")")) {
      read();
      while (this.skip(",")) read();
    }
    this.expect(")", "or ',' in the list");
    return args;
  }

  assignment() {
    const kind = this.skip("new") ? (this.assignment(), "other") : this.value();
    if (!this.skip("=")) return kind;
    this.assignment();
    return "assignment";
  }

  value() {
    if (this.is("[")) {
      const open = this.next();
      // A comma is accepted anywhere except directly after the '['.
      if (!this.is("]") && !this.is("eof")) this.assignment();
      this.until("]", open, () => this.skip(",") || this.assignment());
      return "other";
    }
    if (this.is("{")) {
      const open = this.next();
      this.until("}", open, () => {
        this.next();
        this.expect(":", "after the map key");
        this.assignment();
        this.skip(",");
      });
      return "other";
    }
    return this.logical();
  }

  binary(operand, ...operators) {
    let kind = operand.call(this);
    while (this.valueIn(...operators)) {
      this.next();
      operand.call(this);
      kind = "other";
    }
    return kind;
  }

  logical() {
    return this.binary(this.relational, "&&", "||");
  }

  relational() {
    return this.binary(this.additive, "==", ">=", "<=", "<", ">", "!=");
  }

  additive() {
    return this.binary(this.multiplicative, "+", "-");
  }

  multiplicative() {
    return this.binary(this.unary, "*", "/", "%");
  }

  unary() {
    if (this.is("operator") && this.valueIn("!", "-")) {
      this.next();
      this.unary();
      return "other";
    }
    let kind = this.callMember(this.primary());
    while (this.is("[")) kind = this.callMember(kind);
    return kind;
  }

  // The order is fixed: call, then [index]..., then .name..., then call.
  callMember(kind) {
    const call = () => {
      if (!this.is("(")) return;
      this.args("to start the arguments");
      kind = "other";
    };
    call();
    while (this.skip("[")) {
      this.assignment();
      this.expect("]", "after the index");
      kind = "other";
    }
    while (this.skip(".")) {
      this.primary();
      kind = "other";
    }
    call();
    return kind;
  }

  primary() {
    const token = this.at();
    switch (token.type) {
      case "identifier":
      case "string":
        this.next();
        return token.type;
      case "number":
        this.next();
        return "other";
      case "func":
        this.next();
        this.functionRest("after 'func'");
        return "other";
      case ";":
        if (this.index !== this.emptyAllowedAt) {
          this.warn("Missing value before ';'. bug-lang uses 0 here.", token.start, token.end);
        }
        this.next();
        return "other";
      case "(":
        return this.fail("Unexpected '('. bug-lang does not support parentheses for grouping.");
      case ".":
        return this.fail("Unexpected '.'. Store the call result in a variable before using '.' on it.");
      default:
        return this.fail(`Unexpected ${this.describe()}.`);
    }
  }
}

function check(code) {
  const problems = [];
  const warn = (message, start, end) => problems.push({ severity: "warning", message, start, end });
  try {
    new Parser(tokenize(code, warn), warn).program();
  } catch (error) {
    if (!(error instanceof SyntaxProblem)) {
      if (error instanceof RangeError) return problems; // nested too deeply to check
      throw error;
    }
    const { message, start, end } = error;
    problems.push({ severity: "error", message, start, end });
  }
  return problems;
}

module.exports = { check };
