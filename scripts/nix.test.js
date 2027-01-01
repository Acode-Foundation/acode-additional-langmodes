import assert from "node:assert/strict";
import fs from "node:fs";
import { CompletionContext } from "@codemirror/autocomplete";
import {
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
	nix,
	nixComplete,
	nixLanguage,
	nixMode,
} from "../src/languages/nix/index.js";
import { parser } from "../src/languages/nix/parser.js";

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
		extensions: [nix(), indentUnit.of("  ")],
	});
}

// -- 1. Tree fixtures -------------------------------------------------------

const fixturePath = "src/languages/nix/test.txt";
const treeTests = fileTests(fs.readFileSync(fixturePath, "utf8"), fixturePath);
for (const test of treeTests) test.run(parser);
console.log(`Validated ${treeTests.length} Nix parser fixtures.`);

// -- 2. A realistic file ----------------------------------------------------

const moduleSource = `#!/usr/bin/env nix-build
{
  config,
  lib,
  pkgs,
  port ? 80 * 100,
  ...
}@args:

with lib;

let
  cfg = config.services.demo;
  inherit (lib) mkOption types;
  inherit (pkgs) stdenv fetchurl;

  /**
    Joins names with a dash.
  */
  join = sep: names: concatStringsSep sep (filter (n: n != "") names);

  script = pkgs.writeShellScript "run" ''
    export PATH=\${makeBinPath [ pkgs.coreutils ]}:$PATH
    echo ''\${HOME} $\${x} '''quoted''' "it's"
    exec \${cfg.package}/bin/demo --port \${toString port}
  '';
in
{
  imports = [ ./hardware.nix ../common/\${args.name}.nix <nixpkgs/nixos> ];

  options.services.demo = {
    enable = mkEnableOption "the demo";
    extra."\${join "-" [ "a" ]}" = mkOption {
      type = types.attrsOf (types.nullOr types.str);
      default = { };
    };
  };

  config = mkIf (cfg.enable && !(cfg.disabled.reason or false)) {
    assertions = [ { assertion = port >= 1024 -> cfg.user != null; message = "no"; } ];
    environment.etc = mapAttrs' (n: v: nameValuePair "x/\${n}" { text = v; }) cfg.extra // rec {
      a.source = if stdenv.isLinux then /etc/a else ~/b;
      b = -1.5e3;
    };
    systemd.services.demo = assert cfg != { }; { script = "\${script}"; };
  };
}
`;

{
	const tree = parser.parse(moduleSource);
	assert.equal(tree.length, moduleSource.length);
	assert.deepEqual(errorPositions(tree), []);
}
console.log("Validated a realistic Nix module.");

// -- 3. Incomplete code -----------------------------------------------------

// Editors hold half-typed code almost all of the time: every prefix of a real
// file must parse without throwing and must cover the whole input.
for (let end = 0; end <= moduleSource.length; end++) {
	const tree = parser.parse(moduleSource.slice(0, end));
	assert.equal(tree.length, end, `prefix of ${end} chars`);
}
for (const garbage of [
	"}}}",
	"let let in in",
	'"${',
	'"\\',
	"''${",
	"''\\",
	"/*",
	"/**",
	"./${",
	"~/",
	"a/",
	"<nixpkgs",
	"{ = ; }",
	"\u0000\u0001 \uffff",
]) {
	assert.equal(parser.parse(garbage).length, garbage.length, garbage);
}

// A mistake must not leak into the bindings that follow it.
for (const broken of ["a =", "a", "a = b.", "a = 1", "a = [ 1 ", "inherit ("]) {
	const source = `{\n  x = 1;\n  s = {\n    ${broken};\n  };\n  y = { z = 2; };\n}\n`;
	const set = parser.parse(source).topNode.getChild("AttrSet");
	assert(set, broken);
	const last = set.getChildren("Binding").at(-1);
	assert.equal(
		source.slice(last.from, last.to),
		"y = { z = 2; };",
		`bindings after ${JSON.stringify(broken)}`,
	);
}

// Reparsing after an edit reuses old nodes and must give the same tree as a
// parse from scratch, also when the edit changes how text far away is read.
for (const [text, insert] of [
	["mkOption types;", "mkOption types"],
	["Joins names", "Joins */ names"],
	['"run" \'\'', '"run" "'],
	["''${HOME}", "${HOME}"],
	["toString port}", "toString port"],
	["{ };\n    };", "{ };\n    "],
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
console.log("Validated incomplete, invalid and edited Nix code.");

// -- 4. Highlighting --------------------------------------------------------

const highlighter = tagHighlighter([
	{ tag: t.lineComment, class: "comment" },
	{ tag: t.blockComment, class: "comment" },
	{ tag: t.docComment, class: "doc" },
	{ tag: t.number, class: "number" },
	{ tag: t.string, class: "string" },
	{ tag: t.special(t.string), class: "path" },
	{ tag: t.url, class: "url" },
	{ tag: t.escape, class: "escape" },
	{ tag: t.special(t.brace), class: "interp" },
	{ tag: t.bool, class: "bool" },
	{ tag: t.null, class: "null" },
	{ tag: t.variableName, class: "var" },
	{ tag: t.standard(t.variableName), class: "builtin" },
	{ tag: t.definition(t.variableName), class: "def" },
	{ tag: t.function(t.variableName), class: "call" },
	{ tag: t.standard(t.function(t.variableName)), class: "builtincall" },
	{ tag: t.function(t.definition(t.variableName)), class: "fundef" },
	{ tag: t.propertyName, class: "prop" },
	{ tag: t.definition(t.propertyName), class: "attr" },
	{ tag: t.function(t.propertyName), class: "method" },
	{ tag: t.controlKeyword, class: "control" },
	{ tag: t.operatorKeyword, class: "wordop" },
	{ tag: t.keyword, class: "keyword" },
	{ tag: t.operator, class: "op" },
]);

{
	// Each source is followed by the expected class of words in it; `#n` picks
	// a later occurrence of the word.
	const cases = [
		["{ a, b ? 1 }@c: a", { a: "def", b: "def", "?": "op", 1: "number", c: "def", "a#2": "var" }],
		["let v = 1; fn = x: x; in v", { let: "keyword", v: "def", fn: "fundef", in: "keyword", "v#2": "var" }],
		["{ a.b = 1; f = { x }: x; }", { a: "prop", b: "attr", f: "fundef", x: "def" }],
		["lib.mkIf cond val", { lib: "var", mkIf: "method", cond: "var", val: "var" }],
		["callPackage ./a.nix { }", { callPackage: "call", "./a.nix": "path" }],
		["import <nixpkgs> { }", { import: "builtincall", "<nixpkgs>": "path" }],
		["builtins.map toString xs", { builtins: "builtin", map: "method", toString: "builtincall", xs: "var" }],
		["[ __head map ]", { __head: "builtin", map: "builtin" }],
		["a.b or c", { b: "prop", or: "wordop", c: "var" }],
		["lib.or x y", { or: "method" }],
		["{ inherit (s) or zz; }", { inherit: "keyword", s: "var", or: "prop", zz: "prop" }],
		["with p; assert q; null", { with: "keyword", assert: "control", null: "null" }],
		["if a then true else !b", { if: "control", then: "control", true: "bool", "!": "op" }],
		['"a\\n${b}c"', { '"a': "string", "\\n": "escape", "${": "interp", b: "var", "}": "interp", 'c"': "string" }],
		["''a''${b}$c''", { "''": "string", a: "string", "''$": "escape", "{b}$c": "string" }],
		["./a/${b}/c", { "./a/": "path", "${": "interp", b: "var", "/c": "path" }],
		["github:nixos/nixpkgs", { "github:nixos/nixpkgs": "url" }],
		["/** d */ x /* e */ # f", { "/** d */": "doc", x: "var", "/* e */": "comment", "# f": "comment" }],
	];
	for (const [source, expected] of cases) {
		const classes = new Array(source.length).fill("");
		const tree = nixLanguage.parser.parse(source);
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
console.log("Validated Nix syntax highlighting.");

// -- 5. Indentation ---------------------------------------------------------

{
	// The cursor sits at the start of a line; the number is its indentation.
	const cases = [
		["{\n|", 2],
		["{\n  a = 1;\n|", 2],
		["{\n  a = 1;\n|}", 0],
		["{\n  a = {\n|", 4],
		["{\n  a = {\n|  };\n}", 2],
		["{\n  a =\n|", 4],
		["{\n  a =\n|    b;\n}", 4],
		["{ pkgs }:\n|", 0],
		["{ pkgs }:\n|{ }", 0],
		["{\n  pkgs,\n|", 2],
		["{\n  pkgs,\n|}: pkgs", 0],
		["{ pkgs }:\n\nwith pkgs;\n|", 0],
		["{\n  f = x:\n|    x;\n}", 4],
		["{\n  f = x: y:\n|    x;\n}", 4],
		["{\n  f = x: {\n|", 4],
		["{\n  f =\n    x:\n|    x;\n}", 4],
		["{\n  f = with lib;\n|    x;\n}", 4],
		["let\n|", 2],
		["let\n  a = 1;\n|", 2],
		["let\n  a = 1;\n|in\na", 0],
		["let\n  a = 1;\nin\n|a", 0],
		["let\n  a = 1;\nin\n|{ }", 0],
		["{\n  f = let\n    a = 1;\n|  in a;\n}", 2],
		["{\n  f = let\n    a = 1;\n  in\n|    a;\n}", 4],
		["{\n  a = if b\n|    then c else d;\n}", 2],
		["if a then\n|  b\nelse c", 2],
		["if a then\n  b\n|else c", 0],
		["if a then\n  b\nelse if c then\n|  d\nelse e", 2],
		["[\n|", 2],
		["[\n  a\n|  b\n]", 2],
		["[\n  a\n|]", 0],
		["{\n  a = [\n    b\n|  ];\n}", 2],
		["f (\n|  a\n)", 2],
		["f (\n  a\n|)", 0],
		["f (x: {\n|  a = x;\n})", 2],
		["f (x: {\n  a = x;\n|})", 0],
		["f\n|  a", 2],
		["f {\n|  a = 1;\n}", 2],
		["{\n  a =\n    b\n|    ++ c\n    ++ d;\n}", 4],
		["{\n  a = b\n|    ++ c;\n}", 4],
		["{\n  inherit (a)\n|    b;\n}", 4],
		["{\n  s = ''\n|\n  '';\n}", 4],
		["{\n  s = ''\n    a\n|  '';\n}", 2],
	];
	for (const [text, expected] of cases) {
		const { source, pos } = cursorIn(text);
		assert.equal(getIndentation(stateFor(source), pos), expected, text);
	}
	// The text of strings and comments keeps its own layout.
	for (const text of [
		"''\n|  a\n''",
		"''\n  a\n|\n''",
		'"\n|  a\n"',
		"/*\n|  a\n*/",
	]) {
		const { source, pos } = cursorIn(text);
		assert.equal(getIndentation(stateFor(source), pos), null, text);
	}
}
console.log("Validated Nix indentation.");

// -- 6. Folding -------------------------------------------------------------

{
	// Folding the first line must leave exactly the text on the right.
	const cases = [
		["{\n  a = 1;\n}", "{…}"],
		["{\n  a,\n  b,\n}: a", "{…}: a"],
		["[\n  a\n]", "[…]"],
		["f (\n  a\n)", "f (…)"],
		["let\n  a = 1;\nin a", "let…in a"],
		["''\n  a\n''", "''…''"],
		["/*\n a\n*/ 1", "/*…*/ 1"],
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
	for (const source of ["{ a = 1; }", "a", "let\n  a = 1;"]) {
		assert.equal(fold(source), null, source);
	}
}
console.log("Validated Nix folding.");

// -- 7. Bracket matching and language data ----------------------------------

{
	for (const [source, open, close] of [
		["let a = let b = 1; in b; in a", "let", "in"],
		["{ a = { }; }", "{", "}"],
		["f ([ (a) ])", "(", ")"],
		['"${a { }}"', "${", "}"],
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
		{ line: "#", block: { open: "/*", close: "*/" } },
	]);
	const [indentOnInput] = data("indentOnInput");
	for (const line of ["  in", "then", "else", "''", "}", ")", "]"]) {
		assert(indentOnInput.test(line), line);
	}
	assert(!indentOnInput.test("inherit"));
	assert.equal(data("autocomplete").length, 1, "completions are not doubled");
}
console.log("Validated Nix bracket matching and language data.");

// -- 8. Completion ----------------------------------------------------------

{
	const complete = (text, explicit = false) => {
		const { source, pos } = cursorIn(text);
		const result = nixComplete(
			new CompletionContext(stateFor(source), pos, explicit),
		);
		return result?.options.map((option) => option.label) ?? null;
	};

	const words = complete("im|");
	for (const label of ["import", "builtins", "let", "inherit", "flake"]) {
		assert(words.includes(label), label);
	}
	assert(complete("builtins.fr|").includes("fromJSON"));
	assert(!complete("builtins.|").includes("let"));
	assert(complete("{ a = lib.mk|; }").includes("mkIf"));
	assert(complete("{ a = pkgs.lib.|; }").includes("types"));
	assert(complete("{ a = lib.types.|; }").includes("nullOr"));
	assert(complete('"${to|}"').includes("toString"));

	for (const text of [
		"{ a = |; }",
		"{ a = config.ser|; }",
		"{ a = my-lib.m|; }",
		"{ a = 12|; }",
		"{ im|",
		"{ im| = 1; }",
		"{ im|, b }: b",
		"{ inherit im|; }",
		"# im|",
		"/* im| */",
		'"im|"',
		"''im|''",
		"./im|",
	]) {
		assert.equal(complete(text), null, text);
	}
	assert(complete("{ a = |; }", true).includes("let"), "explicit completion");
}
console.log("Validated Nix completion.");

// -- 9. Mode descriptor -----------------------------------------------------

{
	assert.equal(nixMode.name, "nix");
	assert.equal(nixMode.caption, "Nix");
	assert.deepEqual(nixMode.extensions, ["nix"]);
	const support = nixMode.load();
	assert(support instanceof LanguageSupport);
	assert.equal(support.language.name, "nix");
	assert.equal(syntaxTree(stateFor("1")).topNode.name, "Program");
}
console.log("Validated the Nix mode descriptor.");
