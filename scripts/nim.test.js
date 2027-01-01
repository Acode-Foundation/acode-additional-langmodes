import assert from "node:assert/strict";
import fs from "node:fs";
import { CompletionContext } from "@codemirror/autocomplete";
import {
	foldable,
	getIndentation,
	IndentContext,
	indentUnit,
	LanguageSupport,
	matchBrackets,
	syntaxTree,
} from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { TreeFragment } from "@lezer/common";
import { fileTests } from "@lezer/generator/test";
import { highlightTree, tagHighlighter, tags as t } from "@lezer/highlight";
import {
	nim,
	nimComplete,
	nimLanguage,
	nimMode,
} from "../src/languages/nim/index.js";
import { parser } from "../src/languages/nim/parser.js";

// -- helpers ----------------------------------------------------------------

function errorPositions(tree) {
	const errors = [];
	tree.iterate({
		enter(node) {
			if (node.type.isError) errors.push(node.from);
		},
	});
	return errors;
}

/** Splits `|` out of `text`, returning the source and the cursor position. */
function cursorIn(text) {
	const pos = text.indexOf("|");
	assert(pos >= 0, `no cursor in ${JSON.stringify(text)}`);
	return { pos, source: text.slice(0, pos) + text.slice(pos + 1) };
}

function stateFor(doc) {
	return EditorState.create({
		doc,
		extensions: [nim(), indentUnit.of("  ")],
	});
}

// -- 1. Tree fixtures -------------------------------------------------------

const fixturePath = "src/languages/nim/test.txt";
const treeTests = fileTests(fs.readFileSync(fixturePath, "utf8"), fixturePath);
for (const test of treeTests) test.run(parser);
console.log(`Validated ${treeTests.length} Nim parser fixtures.`);

// -- 2. A realistic file ----------------------------------------------------

const moduleSource = `#!/usr/bin/env -S nim r
## Keeps track of \`Shape\` values.
import std/[strformat, tables]
from std/math import PI, sqrt

when defined(js):
  import std/dom
else:
  import std/os as system_os

{.push raises: [].}

type
  Kind* {.pure.} = enum  ## What it is
    Circle = "circle"
    Square, Triangle

  Shape* = ref object of RootObj
    name*, label: string
    case kind*: Kind
    of Circle:
      radius: float
    of Square, Triangle: side {.requiresInit.}: float

  Visitor = proc (shape: Shape; depth = 0): bool {.closure, gcsafe.}
  Store[K, V] = object
    items: Table[K, seq[V]]
    size: tuple[used: int, free: int]

const
  limit = 0xFF'u8
  names: array[2, string] = ["a", "b"]

var registry {.threadvar.}: Table[string, Shape]

#[ Nested #[ comments ]# work ]#
proc area*(shape: Shape): float {.inline.} =
  ## The area in square units.
  case shape.kind
  of Circle: result = PI * shape.radius ^ 2
  of Square:
    result = shape.side * shape.side
  else:
    # An equilateral one.
    result = sqrt(3.0) / 4 *
      shape.side

func \`<\`(a, b: Shape): bool = a.area < b.area

iterator visit*[K, V](store: Store[K, V],
                      reverse = false): (K, V) =
  for key, values in store.items.pairs:
    for value in values: yield (key, value)

template withShape(shape: Shape; body: untyped): untyped =
  block:
    let it {.inject.} = shape
    body

macro trace(args: varargs[typed]): untyped =
  result = quote do:
    echo "tracing"

proc run(shapes: seq[Shape], visitor: Visitor = nil) =
  var (count, total) = (0, 0.0)
  while count < shapes.len and not shapes[^1].isNil:
    let shape = shapes[count]
    inc count
    if visitor != nil and visitor(shape):
      continue
    elif shape.name notin registry: registry[shape.name] = shape
    try:
      total += shape.area
      if total > 1e6'f64:
        raise newException(ValueError, "too \\"large\\"\\n")
    except ValueError as e:
      stderr.writeLine e.msg
    except IOError, OSError: discard
    finally:
      echo fmt"{shape.name:>10} {{{total:.2f}}}", r"\\d", 'x'
  shapes.apply(proc (shape: Shape) =
    echo cast[int](addr shape[])
  )
  let label = if total > 10: "large" else: "small"
  echo """
  "quoted" \${label}
"""

when isMainModule:
  run @[Shape(kind: Circle, name: "c", radius: 1.5)]
`;

{
	const tree = parser.parse(moduleSource);
	assert.equal(tree.length, moduleSource.length);
	assert.deepEqual(errorPositions(tree), []);
	const routines = tree.topNode.getChildren("RoutineDeclaration");
	assert.deepEqual(
		routines.map(({ node }) => {
			const name = node.getChild("RoutineName");
			return moduleSource.slice(name.from, name.to);
		}),
		["area", "`<`", "visit", "withShape", "trace", "run"],
	);
	// The line endings of other systems make no difference.
	assert.equal(
		parser.parse(moduleSource.replaceAll("\n", "\r\n")).toString(),
		tree.toString(),
	);
}
console.log("Validated a realistic Nim module.");

// -- 3. Incomplete code -----------------------------------------------------

/** Siblings must not overlap and children must be inside of their parent. */
function assertNesting(node, source) {
	let end = node.from;
	for (let child = node.firstChild; child; child = child.nextSibling) {
		assert(
			child.from >= end && child.to <= node.to,
			`${child.name} in ${node.name} at ${child.from} of ${source}`,
		);
		end = child.to;
		assertNesting(child, source);
	}
}

// Editors hold half-typed code almost all of the time: every prefix of a real
// file must parse without throwing and must cover the whole input.
for (let end = 0; end <= moduleSource.length; end++) {
	const tree = parser.parse(moduleSource.slice(0, end));
	assert.equal(tree.length, end, `prefix of ${end} chars`);
}
// The same goes for a file that misses one of its lines.
{
	const lines = moduleSource.split("\n");
	for (let i = 0; i < lines.length; i++) {
		const source = lines.filter((_, index) => index !== i).join("\n");
		const tree = parser.parse(source);
		assert.equal(tree.length, source.length, `without line ${i + 1}`);
		assertNesting(tree.topNode, `the module without line ${i + 1}`);
	}
}
for (const garbage of [
	")))",
	"]}).}",
	"{.",
	".}",
	"((((",
	"if if else else",
	"of of of",
	"  indented\n dedented\n   indented",
	"proc",
	"proc proc proc",
	"type type",
	"type\n  A = enum\n  B = object\n",
	"let",
	"let let = = let",
	'"',
	'"\\',
	'"""',
	'fmt"{',
	'fmt"{{}',
	'fmt"""{a',
	"#[",
	"##[ #[ ]#",
	"`",
	"'",
	"'a",
	"0x",
	"case\nof\nelse\n",
	"\t\tx\n \ty",
	"import [",
	"a = = b",
	": : :",
	"\u0000\u0001 \uffff",
]) {
	assert.equal(parser.parse(garbage).length, garbage.length, garbage);
}

// A mistake must not leak into the declarations that follow it.
for (const broken of [
	"let a =",
	"let a = )",
	"let a = 1 +",
	"var",
	"a.",
	"a =",
	"if a",
	"if a:",
	"if a and",
	"for a in",
	"while",
	"case a",
	"case a\nof",
	"try:",
	"return",
	"import",
	"import std/[a",
	"foo(a",
	'foo "a',
	"proc g(a: int",
	"proc g(): int =",
	"proc g",
	"type A = object",
	"type A =",
	"type",
	"type\n  A = enum",
	"const x:",
]) {
	const source = `${broken}\nproc f() =\n  echo 1\nconst z = 2\nfunc h() = discard\n`;
	const tree = parser.parse(source);
	assertNesting(tree.topNode, JSON.stringify(broken));
	const last = tree.topNode.lastChild;
	assert.equal(
		source.slice(last.from, last.to),
		"func h() = discard",
		`declarations after ${JSON.stringify(broken)}`,
	);
}

// Reparsing after an edit reuses old nodes and must give the same tree as a
// parse from scratch, also when the edit changes how text far away is read.
for (const [text, insert] of [
	["case shape.kind\n", "case shape\n"],
	["    let shape = shapes[count]\n", "  let shape = shapes[count]\n"],
	["  of Square:\n", "    of Square:\n"],
	["when defined(js):", "when defined(js)"],
	["comments ]# work", "comments work"],
	['echo """', 'echo "'],
	["{total:.2f}", "{total:.2f"],
	["raise newException(", "raise newException"],
	["(shape: Shape) =\n", "(shape: Shape)\n"],
	["Square, Triangle\n", "Square, Triangle,\n"],
	["sqrt(3.0) / 4 *", "sqrt(3.0) / 4"],
	["\ntype\n", "\n"],
]) {
	const from = moduleSource.indexOf(text);
	assert(from >= 0, text);
	const toA = from + text.length;
	const toB = from + insert.length;
	const source =
		moduleSource.slice(0, from) + insert + moduleSource.slice(toA);
	const fragments = TreeFragment.applyChanges(
		TreeFragment.addTree(parser.parse(moduleSource)),
		[{ fromA: from, toA, fromB: from, toB }],
	);
	assert.equal(
		parser.parse(source, fragments).toString(),
		parser.parse(source).toString(),
		`incremental parse after typing ${JSON.stringify(insert)}`,
	);
}
console.log("Validated incomplete, invalid and edited Nim code.");

// -- 4. Highlighting --------------------------------------------------------

const highlighter = tagHighlighter([
	{ tag: t.lineComment, class: "comment" },
	{ tag: t.blockComment, class: "comment" },
	{ tag: t.docComment, class: "doc" },
	{ tag: t.number, class: "number" },
	{ tag: t.character, class: "char" },
	{ tag: t.string, class: "string" },
	{ tag: t.special(t.string), class: "spec" },
	{ tag: t.escape, class: "escape" },
	{ tag: t.special(t.brace), class: "interp" },
	{ tag: t.bool, class: "bool" },
	{ tag: t.null, class: "null" },
	{ tag: t.self, class: "self" },
	{ tag: t.variableName, class: "var" },
	{ tag: t.definition(t.variableName), class: "def" },
	{ tag: t.constant(t.variableName), class: "const" },
	{ tag: t.function(t.variableName), class: "call" },
	{ tag: t.standard(t.function(t.variableName)), class: "builtincall" },
	{ tag: t.function(t.definition(t.variableName)), class: "fundef" },
	{ tag: t.propertyName, class: "prop" },
	{ tag: t.definition(t.propertyName), class: "field" },
	{ tag: t.function(t.propertyName), class: "method" },
	{ tag: t.typeName, class: "type" },
	{ tag: t.standard(t.typeName), class: "builtintype" },
	{ tag: t.definition(t.typeName), class: "typedef" },
	{ tag: t.namespace, class: "module" },
	{ tag: t.labelName, class: "label" },
	{ tag: t.annotation, class: "pragma" },
	{ tag: t.meta, class: "meta" },
	{ tag: t.modifier, class: "export" },
	{ tag: t.controlKeyword, class: "control" },
	{ tag: t.operatorKeyword, class: "wordop" },
	{ tag: t.definitionKeyword, class: "defkey" },
	{ tag: t.moduleKeyword, class: "modkey" },
	{ tag: t.keyword, class: "keyword" },
	{ tag: t.operator, class: "op" },
	{ tag: t.paren, class: "paren" },
	{ tag: t.squareBracket, class: "square" },
	{ tag: t.brace, class: "brace" },
]);

{
	// Each source is followed by the expected class of words in it; `#n` picks
	// a later occurrence of the word.
	const cases = [
		["import std/tables as t except x", { import: "modkey", std: "module", tables: "module", "as": "modkey", except: "modkey" }],
		["from a import b", { from: "modkey", a: "module", import: "modkey" }],
		["let a* = b", { let: "defkey", a: "def", "*": "export", b: "var" }],
		["proc add*[T](x: int; y = z): T = x", { proc: "defkey", add: "fundef", "*": "export", T: "type", x: "def", int: "type", y: "def", z: "var", "T#2": "type", "x#2": "var", "(": "paren", "[": "square" }],
		["type A = ref object of B\n  c*: D", { type: "defkey", A: "typedef", ref: "keyword", object: "defkey", "of": "wordop", B: "type", c: "field", D: "type" }],
		["type E = enum one, two = 2", { enum: "defkey", one: "const", two: "const", 2: "number" }],
		["type P = tuple[q: int]", { tuple: "defkey", q: "field" }],
		["result = foo(a).bar", { result: "self", foo: "call", a: "var", bar: "prop" }],
		["echo a.b(c).d e", { echo: "builtincall", a: "var", b: "method", d: "method", e: "var" }],
		["x.type", { type: "prop" }],
		["let s = newSeq[int](3)", { newSeq: "builtincall", int: "builtintype", 3: "number" }],
		["case x\nof 1: a\nelse: b", { case: "control", of: "control", else: "control" }],
		["for i in xs: discard", { for: "control", i: "def", in: "control", xs: "var", discard: "control" }],
		["if a in b and not c: break d", { if: "control", in: "wordop", and: "wordop", not: "wordop", break: "control", d: "label" }],
		["x of Y", { of: "wordop", Y: "type" }],
		["try: a()\nexcept E1 as e: raise\nfinally: b()", { try: "control", a: "call", except: "control", raise: "control", finally: "control" }],
		["proc f() {.inline, cdecl: a.}", { "{.": "meta", inline: "pragma", cdecl: "pragma", a: "var", ".}": "meta" }],
		["a = nil == true", { nil: "null", "==": "op", true: "bool" }],
		["cast[ptr int](addr a)", { cast: "keyword", ptr: "keyword", addr: "keyword" }],
		['"a\\n"', { '"a': "string", "\\n": "escape", '"#2': "string" }],
		['r"a\\n"', { 'r"a\\n"': "string" }],
		['"""a"b"""', { '"""a"b"""': "string" }],
		['fmt"a{b:>3}{{"', { fmt: "call", '"a': "string", "{": "interp", b: "var", ":>3": "spec", "}": "interp", "{{": "escape", '"#2': "string" }],
		["'a' # b", { "'a'": "char", "# b": "comment" }],
		["## d\n#[ e ]# f", { "## d": "doc", "#[ e ]#": "comment", f: "var" }],
	];
	for (const [source, expected] of cases) {
		const classes = new Array(source.length).fill("");
		const tree = nimLanguage.parser.parse(source);
		assert.deepEqual(errorPositions(tree), [], source);
		highlightTree(tree, highlighter, (from, to, cls) => {
			classes.fill(cls, from, to);
		});
		for (const [key, cls] of Object.entries(expected)) {
			const [, text, nth = "1"] = /^(.+?)(?:#(\d))?$/s.exec(key);
			// Words are matched as a whole.
			const isWord = /^\w+$/.test(text);
			let from = -1;
			for (let i = 0; i < Number(nth); i++) {
				do {
					from = source.indexOf(text, from + 1);
				} while (
					isWord &&
					from >= 0 &&
					(/\w/.test(source[from - 1] ?? "") ||
						/\w/.test(source[from + text.length] ?? ""))
				);
			}
			assert(from >= 0, `${key} not in ${source}`);
			assert.deepEqual(
				[...new Set(classes.slice(from, from + text.length))],
				[cls],
				`${key} in ${source}`,
			);
		}
	}

	// Nothing but whitespace and punctuation is left without a style.
	const tree = nimLanguage.parser.parse(moduleSource);
	const styled = new Array(moduleSource.length).fill(false);
	highlightTree(tree, highlighter, (from, to) => styled.fill(true, from, to));
	for (let i = 0; i < moduleSource.length; i++) {
		assert(
			styled[i] || /[\s=.,;:]/.test(moduleSource[i]),
			`no style for ${JSON.stringify(moduleSource.slice(i, i + 20))}`,
		);
	}
}
console.log("Validated Nim syntax highlighting.");

// -- 5. Indentation ---------------------------------------------------------

{
	// The cursor sits at the start of a line; the number is its indentation.
	const cases = [
		["proc f() =\n|", 2],
		["proc f() =\n  a\n|", 2],
		["proc f() =\n  a\n\n|", 2],
		["proc f() =\n  if a:\n|", 4],
		["proc f() =\n  if a:\n    b\n|", 4],
		["proc f(a: int,\n|", 2],
		["proc f(\n|) =", 0],
		["proc f(\n  a: int\n|) =", 0],
		["proc f() = # why\n|", 2],
		["proc f()\n|", 0],
		["let x =\n|", 2],
		["let x = 1\n|", 0],
		["let\n|", 2],
		["let\n  a = 1\n|", 2],
		["import\n|", 2],
		["import a\n|", 0],
		["let x = a +\n|", 2],
		["let x = a and\n|", 2],
		["type\n|", 2],
		["type\n  A = object\n|", 4],
		["type\n  A = ref object of B\n|", 4],
		["type\n  A = object\n    b: int\n|", 4],
		["type\n  A = enum\n|", 4],
		["type\n  A = enum\n    b, c,\n|", 4],
		["type\n  A = int\n|", 2],
		["case a\n|of b: c", 0],
		["case a\nof b:\n|", 2],
		["case a\nof b:\n  c\n|of d: e", 0],
		["case a\nof b:\n  c\n|else: e", 0],
		["proc f() =\n  case a\n|  of b: c", 2],
		["if a:\n  b\n|else:", 0],
		["if a:\n  b\n|elif c:", 0],
		["if a:\n  if b:\n    c\n|  else:", 2],
		["if a:\n  if b:\n    c\n|else:", 0],
		["if a:\n  if b:\n    c\n  else:\n    d\n|else:", 0],
		["try:\n  a\n|except E:", 0],
		["try:\n  a\n|finally:", 0],
		["proc f() =\n  try:\n    a\n  except E:\n    b\n|  finally:", 2],
		["proc f() =\n  a\n|proc g() = b", 0],
		["proc f() =\n  a\n|  b", 2],
		["foo(\n|", 2],
		["foo(\n|)", 0],
		["foo(\n  a,\n|  b)", 2],
		["let a = [\n  1,\n|]", 0],
		["let a = {\n|  1: 2}", 2],
		["proc f() {.\n|  inline\n.}", 2],
		["a.b(proc (x: int) =\n|", 2],
		["a.b(proc (x: int) =\n  c\n|)", 0],
		["a.b(proc (x: int) =\n  c\n|", 2],
		["test \"a\":\n|", 2],
		["test \"a\":\n  let b = quote do:\n|", 4],
		["proc f() =\n  ## Doc.\n|", 2],
	];
	for (const [text, expected] of cases) {
		const { source, pos } = cursorIn(text);
		assert.equal(getIndentation(stateFor(source), pos), expected, text);
	}
	// What a line break gives: here, the cursor is where it is inserted.
	for (const [text, expected] of [
		["proc f() =|", 2],
		["proc f() =\n  a|", 2],
		["proc f() =\n  a|\n\nproc g() = b", 2],
		["proc f() =\n  if a:|", 4],
		["proc f() =\n  if a:|\n  b", 4],
		["if a:\n  b\nelse:|", 2],
		["if a: b|", 0],
		["foo(|)", 2],
		["type\n  A = object|", 4],
		["type\n  A = object\n    b: int|", 4],
		["let a = 1|", 0],
	]) {
		const { source, pos } = cursorIn(text);
		const context = new IndentContext(stateFor(source), {
			simulateBreak: pos,
			// The editor puts a closing bracket on another line.
			simulateDoubleBreak: source[pos] === ")",
		});
		assert.equal(getIndentation(context, pos), expected, text);
	}
	// Indenting the module again leaves its code as it is.
	const state = stateFor(moduleSource);
	for (let i = 1; i <= state.doc.lines; i++) {
		const line = state.doc.line(i);
		if (!line.text.trim()) continue;
		// Aligned with the parameter above by hand.
		if (line.text.trim().startsWith("reverse = false)")) continue;
		const indent = getIndentation(state, line.from);
		if (indent == null) continue;
		assert.equal(indent, /^ */.exec(line.text)[0].length, `line ${i}: ${line.text}`);
	}
	// The text of strings and comments keeps its own layout.
	for (const text of ['x = """\n|  a\n"""', "#[\n|  a\n]#"]) {
		const { source, pos } = cursorIn(text);
		assert.equal(getIndentation(stateFor(source), pos), null, text);
	}
}
console.log("Validated Nim indentation.");

// -- 6. Folding -------------------------------------------------------------

{
	// Folding the first line must leave exactly the text on the right.
	const cases = [
		["proc f() =\n  a\n  b\n\nc", "proc f() =…\n\nc"],
		["if a:\n  b\nelse:\n  c", "if a:…\nelse:\n  c"],
		["type\n  A = int\n  B = int\n\nc", "type…\n\nc"],
		["type A = object\n  b: int\nc", "type A = object…\nc"],
		["let\n  a = 1\n  b = 2", "let…"],
		["case a\nof b: c\nelse: d\ne", "case a…\ne"],
		["foo(\n  a,\n  b\n)", "foo(…)"],
		["@[\n  1,\n  2\n]", "@[…]"],
		["#[\n a\n]# b", "#[…]# b"],
		['"""\n  a\n"""', '"""…"""'],
	];
	const fold = (source) => {
		const state = stateFor(source);
		const line = state.doc.line(1);
		return foldable(state, line.from, line.to);
	};
	for (const [source, expected] of cases) {
		const range = fold(source);
		assert(range, `nothing to fold in ${JSON.stringify(source)}`);
		assert.equal(
			`${source.slice(0, range.from)}…${source.slice(range.to)}`,
			expected,
		);
	}
	for (const source of ["proc f() = a", "a", "let a = 1\nlet b = 2", "#[\n a"]) {
		assert.equal(fold(source), null, source);
	}
}
console.log("Validated Nim folding.");

// -- 7. Bracket matching and language data ----------------------------------

{
	for (const [source, open, close] of [
		["proc f() {.inline, a: [1].}", "{.", ".}"],
		["f ([ (a) ])", "(", ")"],
		["{ a: { } }", "{", "}"],
		['fmt"{a[{1}]}"', "{", "}"],
	]) {
		const from = source.indexOf(open);
		const to = source.lastIndexOf(close);
		const state = stateFor(source);
		const forward = matchBrackets(state, from, 1);
		assert(forward?.matched, `${open} in ${source}`);
		assert.equal(forward.end.from, to, `${open} in ${source}`);
		const backward = matchBrackets(state, to + close.length, -1);
		assert(backward?.matched, `${close} in ${source}`);
		assert.equal(backward.end.from, from, `${close} in ${source}`);
	}

	const data = (name) => stateFor("").languageDataAt(name, 0);
	assert.deepEqual(data("commentTokens"), [
		{ line: "#", block: { open: "#[", close: "]#" } },
	]);
	const [indentOnInput] = data("indentOnInput");
	for (const line of ["  else:", "elif ", "of ", "finally:", "}", ")", ".}"]) {
		assert(indentOnInput.test(line), line);
	}
	assert(!indentOnInput.test("offset"));
	assert.equal(data("autocomplete").length, 1, "completions are not doubled");
}
console.log("Validated Nim bracket matching and language data.");

// -- 8. Completion ----------------------------------------------------------

{
	const complete = (text, explicit = false) => {
		const { source, pos } = cursorIn(text);
		const result = nimComplete(
			new CompletionContext(stateFor(source), pos, explicit),
		);
		return result?.options.map((option) => option.label) ?? null;
	};

	const words = complete("pr|");
	for (const label of ["proc", "echo", "seq", "true", "result", "object"]) {
		assert(words.includes(label), label);
	}
	assert(complete("import std/str|").includes("strutils"));
	assert(complete("import std/[os, str|]").includes("strutils"));
	assert(!complete("import st|").includes("proc"));
	assert(complete("proc f() {.in|.}").includes("inline"));
	assert(complete("proc f() {.|.}").includes("inline"));
	assert(!complete("proc f() {.in|.}").includes("proc"));
	assert(complete("a.sp|").includes("split"));
	assert(complete("a.|").includes("len"));
	assert(!complete("a.|").includes("proc"));
	assert(complete("let a: s|").includes("string"));
	assert(complete('fmt"{re|}"').includes("repr"));

	for (const text of [
		"a = |",
		"a = 12|",
		"1..|",
		"proc ma|",
		"proc f(a|)",
		"let a|",
		"type Fo|",
		"type A = object\n  na|",
		"for it| in x: a",
		"# im|",
		"#[ im| ]#",
		'"im|"',
		'"""im|"""',
		'fmt"im|"',
	]) {
		assert.equal(complete(text), null, text);
	}
	assert(complete("a = |", true).includes("if"), "explicit completion");
}
console.log("Validated Nim completion.");

// -- 9. Mode descriptor -----------------------------------------------------

{
	assert.equal(nimMode.name, "nim");
	assert.equal(nimMode.caption, "Nim");
	assert.deepEqual(nimMode.extensions, ["nim", "nims", "nimble"]);
	const support = nimMode.load();
	assert(support instanceof LanguageSupport);
	assert.equal(support.language.name, "nim");
	assert.equal(syntaxTree(stateFor("1")).topNode.name, "Program");
}
console.log("Validated the Nim mode descriptor.");
