import assert from "node:assert/strict";
import fs from "node:fs";
import { CompletionContext } from "@codemirror/autocomplete";
import {
	ensureSyntaxTree,
	foldable,
	getIndentation,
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
	lua,
	luaComplete,
	luaLanguage,
	luaMode,
} from "../src/languages/lua/index.js";
import { parser as annotationParser } from "../src/languages/lua/annotation/parser.js";
import { parser } from "../src/languages/lua/parser.js";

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

function names(tree) {
	const result = [];
	tree.iterate({
		enter(node) {
			result.push(node.name);
		},
	});
	return result;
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
		extensions: [lua(), indentUnit.of("  ")],
	});
}

// -- 1. Tree fixtures -------------------------------------------------------

const fixturePath = "src/languages/lua/test.txt";
const treeTests = fileTests(fs.readFileSync(fixturePath, "utf8"), fixturePath);
for (const test of treeTests) test.run(parser);

for (const [source, ...expected] of [
	["---"],
	["--- Adds things.", "DocText Adds things."],
	["---| 'a' # first", "DocText | 'a' # first"],
	["---@async", "DocTag @async"],
	["---@deprecated use b", "DocTag @deprecated", "DocText use b"],
	["--- @param x", "DocTag @param", "DocName x"],
	[
		"---@param x? table<string, integer> | nil the text",
		"DocTag @param",
		"DocName x?",
		"DocType table<string, integer> | nil",
		"DocText the text",
	],
	["---@param ... any", "DocTag @param", "DocName ...", "DocType any"],
	[
		"---@return fun(a: string): boolean ok whether it worked",
		"DocTag @return",
		"DocType fun(a: string): boolean",
		"DocText ok whether it worked",
	],
	["---@type 'a b'|\"c\"", "DocTag @type", "DocType 'a b'|\"c\""],
	["---@class Dog: Animal", "DocTag @class", "DocType Dog", "DocText : Animal"],
	["---@field [string] any", "DocTag @field", "DocType [string]", "DocText any"],
	["---@type fun(", "DocTag @type", "DocType fun("],
	["---@ x", "DocText @ x"],
]) {
	const tree = annotationParser.parse(source);
	assert.equal(tree.length, source.length, source);
	const parts = [];
	tree.iterate({
		enter(node) {
			if (node.name === "DocComment") return;
			parts.push(`${node.name} ${source.slice(node.from, node.to)}`);
		},
	});
	assert.deepEqual(parts, expected, source);
}
console.log(`Validated ${treeTests.length} Lua parser fixtures and annotations.`);

// -- 2. A realistic module --------------------------------------------------

const moduleSource = `#!/usr/bin/env lua
--- A small event emitter.
---@class Emitter
---@field handlers table<string, fun(...)[]>
local Emitter = {}
Emitter.__index = Emitter

local unpack = table.unpack or unpack -- 5.1

--[==[
Creates an emitter. ]] does not end this comment.
]==]
function Emitter.new(options)
  local self = setmetatable({}, Emitter)
  self.handlers, self.name = {}, options and options.name or "default"
  return self
end

---@param event string
function Emitter:on(event, handler)
  local list = self.handlers[event]
  if not list then
    list = {}
    self.handlers[event] = list
  elseif #list >= 0x10 then
    error(("too many handlers for %q\\n"):format(event), 2)
  else
    print("adding", event)
  end
  list[#list + 1] = handler
end

Emitter.emit = function(self, event, ...)
  for i, handler in ipairs(self.handlers[event] or {}) do
    local ok, err = pcall(handler, ...)
    if not ok then goto continue end
    self.count = (self.count or 0) + 1 // 1 << 0
    ::continue::
  end
  local n <const> = select("#", ...)
  repeat local done = n ~= 0 until done or true
  while false do break end
end

local e = Emitter.new { name = [[
multi-line]], on = function() end, [1] = nil; }
e:on("x", function(a, b)
  return a .. b, -a ^ 2
end)
return Emitter
`;

{
	const tree = parser.parse(moduleSource);
	assert.equal(tree.length, moduleSource.length);
	assert.deepEqual(errorPositions(tree), []);
}
console.log("Validated a realistic Lua module.");

// -- 3. Incomplete code -----------------------------------------------------

// Editors hold half-typed code almost all of the time: every prefix of a real
// module must parse without throwing and must cover the whole input.
for (let end = 0; end <= moduleSource.length; end++) {
	const tree = parser.parse(moduleSource.slice(0, end));
	assert.equal(tree.length, end, `prefix of ${end} chars`);
}
for (const garbage of [
	"end end end",
	"function(",
	"if then else",
	'"\\',
	"--[[",
	"---",
	"---@",
	"---@param",
	"---@type fun(",
	"[==[ ]=]",
	"x = = function",
	"\u0000\u0001 \uffff",
]) {
	assert.equal(parser.parse(garbage).length, garbage.length, garbage);
}

// A mistake must not leak into the statements that follow it.
for (const broken of [
	"local x =",
	"foo.",
	"foo:",
	"foo",
	'print("abc',
	"return",
]) {
	const tree = parser.parse(
		`function a()\n  ${broken}\nend\n\nfunction b()\nend\n`,
	);
	assert.equal(
		tree.topNode.getChildren("FunctionDeclaration").length,
		2,
		`functions around ${JSON.stringify(broken)}`,
	);
}

// Reparsing after an edit reuses old nodes and must give the same tree as a
// parse from scratch, also when the edit changes how text far away is read.
for (const [text, insert] of [
	["  return self\n", "  return self --[[\n"],
	["= function(self", "= funct(self"],
	["@param event", "@return event"],
	["--[==[", "--[=["],
	['"default"', '"default'],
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

// The editor first parses about a screenful and later continues from there. The
// comments below used to end up inside the statement before them.
{
	const comments = "--- Some documentation.\n---@type string\n".repeat(200);
	const source = `local a = {}\n${comments}local b\n${comments}f()\n`;
	const state = EditorState.create({ doc: source, extensions: [lua()] });
	assert(syntaxTree(state).length < source.length, "initial parse is partial");
	const tree = ensureSyntaxTree(state, source.length, 10_000);
	assert.equal(tree.toString(), luaLanguage.parser.parse(source).toString());
	assert.equal(tree.topNode.firstChild.to, "local a = {}".length);
}
console.log("Validated incomplete, invalid and edited Lua code.");

// -- 4. Highlighting --------------------------------------------------------

const highlighter = tagHighlighter([
	{ tag: t.meta, class: "meta" },
	{ tag: t.annotation, class: "doctag" },
	{ tag: t.lineComment, class: "comment" },
	{ tag: t.blockComment, class: "comment" },
	{ tag: t.docComment, class: "doc" },
	{ tag: t.typeName, class: "type" },
	{ tag: t.number, class: "number" },
	{ tag: t.string, class: "string" },
	{ tag: t.escape, class: "escape" },
	{ tag: t.bool, class: "bool" },
	{ tag: t.null, class: "nil" },
	{ tag: t.self, class: "self" },
	{ tag: t.variableName, class: "var" },
	{ tag: t.special(t.variableName), class: "vararg" },
	{ tag: t.standard(t.variableName), class: "builtin" },
	{ tag: t.definition(t.variableName), class: "def" },
	{ tag: t.function(t.variableName), class: "call" },
	{ tag: t.standard(t.function(t.variableName)), class: "builtincall" },
	{ tag: t.function(t.definition(t.variableName)), class: "fundef" },
	{ tag: t.propertyName, class: "prop" },
	{ tag: t.definition(t.propertyName), class: "field" },
	{ tag: t.function(t.propertyName), class: "method" },
	{ tag: t.labelName, class: "label" },
	{ tag: t.modifier, class: "attr" },
	{ tag: t.controlKeyword, class: "control" },
	{ tag: t.definitionKeyword, class: "defkw" },
	{ tag: t.operatorKeyword, class: "wordop" },
	{ tag: t.operator, class: "op" },
]);

{
	// Each source is followed by the expected class of words in it; `#n` picks
	// a later occurrence of the word.
	const cases = [
		["#!/bin/lua\n", { "#!/bin/lua": "meta" }],
		[
			"local function add(a, b) return a + b end",
			{
				local: "defkw",
				function: "defkw",
				add: "fundef",
				"a#3": "def",
				return: "control",
				"+": "op",
				end: "defkw",
			},
		],
		["if x then y() end", { if: "control", x: "var", "y": "call", end: "control" }],
		["M.a.b = function() end", { M: "var", a: "prop", b: "fundef" }],
		["function M.a:go() end", { M: "var", a: "prop", go: "fundef" }],
		["t = { on = function() end, k = 1 }", { on: "fundef", k: "field" }],
		["obj.x.run(y.z)", { obj: "var", x: "prop", run: "method", y: "var", z: "prop" }],
		["obj:run 'q'", { run: "method", q: "string" }],
		["print(string.rep(s))", { print: "builtincall", string: "builtin", rep: "method" }],
		["self.x = nil ~= true", { self: "self", nil: "nil", "~=": "op", true: "bool" }],
		["local v <const> = ...", { v: "def", const: "attr", "...": "vararg" }],
		["goto top ::top::", { goto: "control", top: "label", "top#2": "label" }],
		["x = not a and #b", { not: "wordop", and: "wordop", "#": "op" }],
		['x = "a\\tb" .. [[c]]', { a: "string", "\\t": "escape", "..": "op", "[[c]]": "string" }],
		["x = 0x1p4 -- n", { "0x1p4": "number", "-- n": "comment" }],
		[
			"---@param name string|nil the name\n",
			{ "@param": "doctag", name: "var", "string|nil": "type", "the name": "doc" },
		],
	];
	for (const [source, expected] of cases) {
		const classes = new Array(source.length).fill("");
		const tree = luaLanguage.parser.parse(source);
		assert.deepEqual(errorPositions(tree), [], source);
		highlightTree(tree, highlighter, (from, to, cls) => {
			classes.fill(cls, from, to);
		});
		for (const [key, cls] of Object.entries(expected)) {
			const [, text, nth = "1"] = /^(.+?)(?:#(\d))?$/.exec(key);
			let from = -1;
			for (let i = 0; i < Number(nth); i++) {
				from = source.indexOf(text, from + 1);
			}
			assert(from >= 0, `${key} not in ${source}`);
			assert.deepEqual(
				[...new Set(classes.slice(from, from + text.length))],
				[cls],
				`${key} in ${source}`,
			);
		}
	}
}
console.log("Validated Lua syntax highlighting.");

// -- 5. Indentation ---------------------------------------------------------

{
	// The cursor sits at the start of a line; the number is its indentation.
	const cases = [
		["x = 1\n|", 0],
		["function f()\n|", 2],
		["function f()\n|\nend", 2],
		["function f()\n  x()\n|\nend", 2],
		["function f()\n  x()\n|end", 0],
		["function f()\nend\n|", 0],
		["function f(\n|", 2],
		["local function f()\n  local g = function()\n|", 4],
		["if a then\n|", 2],
		["if a then\n  b()\n|else", 0],
		["if a then\n  b()\n|elseif c then", 0],
		["if a then\n  b()\nelse\n|", 2],
		["if a then\n  b()\nelse\n|\nend", 2],
		["if a then\n  b()\nelse\n  c()\n|end", 0],
		["if a then\n  b()\nelseif c then\n|", 2],
		["if a then\n  b()\nelseif c then\n  d()\n|end", 0],
		["if a\n|  and b then\nend", 2],
		["if a\n|then\nend", 0],
		["while a do\n|", 2],
		["while a\n|do\nend", 0],
		["while a do\n|do end\nend", 2],
		["function f()\n|do end\nend", 2],
		["for i = 1, 2 do\n|", 2],
		["for k, v in pairs(t) do\n  x()\n|end", 0],
		["repeat\n|", 2],
		["repeat\n  x()\n|until y", 0],
		["do\n|", 2],
		["t = {\n|", 2],
		["t = { 1,\n|", 2],
		["t = {\n  a = 1,\n|", 2],
		["t = {\n  a = 1,\n|}", 0],
		["t = {\n  a = {\n|  }\n}", 2],
		["t = {\n  on = function()\n|", 4],
		["foo(a,\n|", 2],
		["foo(\n  a\n|)", 0],
		["foo(function()\n|\nend)", 2],
		["foo(function()\n  x()\n|end)", 0],
		["foo(a, function()\n|", 2],
		["foo({\n|\n})", 2],
		["local x =\n|", 2],
		["function f()\n  local x =\n|end", 0],
		["x = foo\n|:bar()", 2],
		["x = foo\n  :bar()\n|:baz()", 2],
		["x = a ..\n|b", 2],
		["x = a\n  or b and c\n|or d", 2],
		["if\n  a\n|  and b\nthen end", 2],
		["x = (\n  a\n  .. b\n|.. c\n)", 2],
		["return {\n|", 2],
	];
	for (const [text, expected] of cases) {
		const { source, pos } = cursorIn(text);
		assert.equal(getIndentation(stateFor(source), pos), expected, text);
	}
	// The text of long strings and comments keeps its own layout.
	for (const text of ["x = [[\n|  a\n]]", "--[[\n|  a\n]]"]) {
		const { source, pos } = cursorIn(text);
		assert.equal(getIndentation(stateFor(source), pos), null, text);
	}
}
console.log("Validated Lua indentation.");

// -- 6. Folding -------------------------------------------------------------

{
	// Folding the first line must leave exactly the text on the right.
	const cases = [
		["function f(a)\n  x()\nend", "function f(a)…end"],
		["local f = function()\n  x()\nend", "local f = function()…end"],
		["foo(function()\n  x()\nend)", "foo(function()…end)"],
		["foo(\n  a,\n  b\n)", "foo(…)"],
		["if a then\n  b()\nend", "if a then…end"],
		["if a then\n  b()\nelse\n  c()\nend", "if a then…\nelse\n  c()\nend"],
		["while a do\n  b()\nend", "while a do…end"],
		["for i = 1, 2 do\n  b()\nend", "for i = 1, 2 do…end"],
		["repeat\n  b()\nuntil c", "repeat…until c"],
		["do\n  b()\nend", "do…end"],
		["t = {\n  1,\n}", "t = {…}"],
		["x = [==[\n a\n]==]", "x = [==[…]==]"],
		["--[[\n a\n]]", "--[[…]]"],
	];
	const fold = (state, number) => {
		const line = state.doc.line(number);
		return foldable(state, line.from, line.to);
	};
	for (const [source, expected] of cases) {
		const range = fold(stateFor(source), 1);
		assert(range, `nothing to fold in ${JSON.stringify(source)}`);
		assert.equal(
			`${source.slice(0, range.from)}…${source.slice(range.to)}`,
			expected,
		);
	}

	const branches = "if a then\n  b()\nelseif c then\n  d()\nelse\n  e()\nend";
	const state = stateFor(branches);
	for (const [line, text] of [
		[3, "\n  d()"],
		[5, "\n  e()\n"],
	]) {
		const range = fold(state, line);
		assert.equal(branches.slice(range.from, range.to), text);
	}

	for (const source of ["function f() end", "x = 1", "function f()\n  x()"]) {
		assert.equal(fold(stateFor(source), 1), null, source);
	}
}
console.log("Validated Lua folding.");

// -- 7. Bracket matching and language data ----------------------------------

{
	for (const [source, open, close] of [
		["function f() if a then b() else c() end end", "function", "end"],
		["if a then do x() end elseif b then else end", "if", "end"],
		["while a do if b then end end", "do", "end"],
		["for i = 1, 2 do local f = function() end end", "do", "end"],
		["repeat do end until a", "repeat", "until"],
		["f({ (a) })", "(", ")"],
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
		{ line: "--", block: { open: "--[[", close: "]]" } },
	]);
	const [indentOnInput] = data("indentOnInput");
	for (const line of ["  end", "else", "elseif", "until", "}", ")"]) {
		assert(indentOnInput.test(line), line);
	}
	assert(!indentOnInput.test("endpoint"));
	assert.equal(data("autocomplete").length, 1, "completions are not doubled");
}
console.log("Validated Lua bracket matching and language data.");

// -- 8. Completion ----------------------------------------------------------

{
	const complete = (text, explicit = false) => {
		const { source, pos } = cursorIn(text);
		const result = luaComplete(
			new CompletionContext(stateFor(source), pos, explicit),
		);
		return result?.options.map((option) => option.label) ?? null;
	};

	const words = complete("pri|");
	for (const label of ["print", "string", "while", "local function", "goto"]) {
		assert(words.includes(label), label);
	}
	assert(complete("x = string.fo|").includes("format"));
	assert(complete("x = math.|").includes("pi"));
	assert(!complete("x = math.|").includes("print"));
	assert(complete("s:|").includes("upper"));
	assert(complete("('x'):re|").includes("rep"));
	assert(complete("x = a .. pr|").includes("print"));
	assert.deepEqual(complete("local fu|"), ["function"]);
	assert.deepEqual(complete("local x <c|>"), ["close", "const"]);

	for (const text of [
		"x = |",
		"x = foo.ba|",
		"x = my.string.fo|",
		"x = 12|",
		"x = 0xf|",
		"-- pri|",
		"---@param pri|",
		"--[[ pri| ]]",
		'x = "pri|"',
		'x = "a\\n|"',
		"x = [[pri|]]",
		"function pri|() end",
		"function M:pri|() end",
		"function f(pri|) end",
		"for pri| = 1, 2 do end",
		"goto pri|",
	]) {
		assert.equal(complete(text), null, text);
	}
	assert(complete("x = |", true).includes("function"), "explicit completion");
}
console.log("Validated Lua completion.");

// -- 9. Mode descriptor -----------------------------------------------------

{
	assert.equal(luaMode.name, "lua");
	assert.equal(luaMode.caption, "Lua");
	assert.equal(luaMode.replaces, true, "Acode ships a legacy Lua mode");
	assert.deepEqual(luaMode.extensions, ["lua"]);
	const support = luaMode.load();
	assert(support instanceof LanguageSupport);
	assert.equal(support.language.name, "lua");
	assert.equal(names(syntaxTree(stateFor("x = 1")))[0], "Chunk");
}
console.log("Validated the Lua mode descriptor.");
