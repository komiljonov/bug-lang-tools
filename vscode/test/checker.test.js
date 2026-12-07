const test = require("node:test");
const assert = require("node:assert");
const { check } = require("../src/checker");

// Each problem as [severity, the text it underlines].
const marks = (code) => check(code).map((p) => [p.severity, code.slice(p.start, p.end)]);

test("accepts valid code", () => {
  const code = `
import "os"; // izoh 'x'
import "a.b" as c;
var x = -1.5;
class A(Base) {
  func init(a, b = 2) { this.a = a; super().init(a); return; }
}
func f(cb) { return cb({"k": [1, 2,], name: "q\\"\\n\\u0041 o'zbek 😁"}); }
for (x < 10 && !done) { if (x == 1) { break; } elseif (x > 2) { continue; } else { x = x + 1; } }
try { throw("x"); } catch (e) { println(e); }
a = new c.A(); a.list[0] = func(r) { return r["p"]["q"]; };
`;
  assert.deepStrictEqual(check(code), []);
  assert.deepStrictEqual(check(code.replace(/\n/g, "\r\n")), []);
  assert.deepStrictEqual(check(""), []);
});

test("reports errors where they are", () => {
  const cases = [
    ["if (a { b(); }", "{"],
    ["func f() { a();", "{"],
    ["x = [1, 2", "["],
    ["x = {1: 2", "{"],
    ["class A() { x = 1; }", "x"],
    ["if (a) {} else if (b) {}", "if"],
    ["func f() { return }", "return"],
    ["func f(1) {}", "1"],
    ["x = (1 + 2) * 3;", "("],
    ["i += 1;", "="],
    ["const x = 1;", "const"],
    ["import os;", "os"],
    ["foo(", "("],
    ['"😁"; foo(1, });', "}"],
    ['x = "abc;\r\ny = "d";', '"abc;'],
    ['x = "a\\qb";', "\\q"],
    ['x = "a\\\\"; y = "b";', '"a\\\\"'],
  ];
  for (const [code, text] of cases) assert.deepStrictEqual(marks(code), [["error", text]], code);
});

test("warns about code the interpreter silently changes", () => {
  const cases = [
    ["x = ;", [";"]],
    ["x = 12ab;", ["12ab", ";"]],
    ["x = 5 @ 3;", ["@"]],
    ["x = 'a';", ["'", "'"]],
    ["class A() { fnc hi() {} }", ["fnc"]],
  ];
  for (const [code, texts] of cases) {
    assert.deepStrictEqual(marks(code), texts.map((t) => ["warning", t]), code);
  }
});
