import { snippetCompletion } from "@codemirror/autocomplete";
import {
	delimitedIndent,
	foldInside,
	foldNodeProp,
	indentNodeProp,
	LanguageSupport,
	LRLanguage,
	syntaxTree,
} from "@codemirror/language";
import { NodeProp } from "@lezer/common";
import { styleTags, tags as t } from "@lezer/highlight";
import {
	builtinConstants,
	builtinFunctions,
	constants,
	globalFunctions,
	keywords,
	libFunctions,
	libNamespaces,
	libTypes,
} from "./keywords.js";
import { parser } from "./parser.js";

// -- Indentation ------------------------------------------------------------

// Closes whatever is around it, and so never continues what is before it.
const closing = /^\s*(?:[\])}]|(?:in|then|else)\b)/;

function startsLine(context, node) {
	const line = context.state.doc.lineAt(node.from);
	return !line.text.slice(0, node.from - line.from).trim();
}

// Expressions that introduce another one: `args: body`, `with lib; body`.
const prefixNodes = new Set([
	"AssertExpression",
	"Function",
	"LetExpression",
	"WithExpression",
]);

/**
 * The body of a function, `with`, `assert` or `let` lines up with the first of
 * them when that starts its line, as in a file that begins with `{ pkgs }:`. In
 * `name = args:` the body goes one unit in.
 */
function bodyIndent(context) {
	let first = context.node;
	while (prefixNodes.has(first.parent?.name) && !startsLine(context, first)) {
		first = first.parent;
	}
	const base = context.baseIndentFor(first);
	return startsLine(context, first) ? base : base + context.unit;
}

function letIndent(context) {
	if (/^\s*in\b/.test(context.textAfter)) return context.baseIndent;
	const end = context.node.getChild("in");
	return end && end.from < context.pos
		? bodyIndent(context)
		: context.baseIndent + context.unit;
}

function prefixIndent(context) {
	if (closing.test(context.textAfter)) return context.continue();
	return bodyIndent(context);
}

function ifIndent(context) {
	return /^\s*(?:then|else)\b/.test(context.textAfter)
		? context.baseIndent
		: context.baseIndent + context.unit;
}

/** Bindings, calls and selections that continue on the next line. */
function continuationIndent(context) {
	if (closing.test(context.textAfter)) return context.continue();
	return context.baseIndent + context.unit;
}

/**
 * The operands of a chain like `a ++ b ++ c` line up: with the first one when
 * that starts its line, and otherwise one unit in from the line it is on.
 */
function operatorIndent(context) {
	if (closing.test(context.textAfter)) return context.continue();
	let chain = context.node;
	while (chain.parent?.name === "BinaryExpression") chain = chain.parent;
	const base = context.baseIndentFor(chain);
	return startsLine(context, chain) ? base : base + context.unit;
}

/**
 * The layout of a multi-line string is content, so only its first line, while
 * that is still empty, and its closing quotes are indented.
 */
function indentedStringIndent(context) {
	const { doc } = context.state;
	if (/^\s*''(?!['$\\])/.test(context.textAfter)) return context.baseIndent;
	if (context.textAfter.trim()) return null;
	const isFirst =
		!doc.sliceString(context.node.from + 2, context.pos).trim() &&
		doc.lineAt(context.pos).number - doc.lineAt(context.node.from).number <= 1;
	return isFirst ? context.baseIndent + context.unit : null;
}

// Nix code indents bracketed content by one unit instead of aligning it with
// the first item.
const bracketIndent = (close) =>
	delimitedIndent({ closing: close, align: false });

// -- Folding ----------------------------------------------------------------

function foldLet(node) {
	const start = node.getChild("let");
	const end = node.getChild("in");
	return start && end ? { from: start.to, to: end.from } : null;
}

function foldIndentedString(node) {
	const end = node.lastChild;
	if (!end || end.from === node.from || end.name !== "''") return null;
	return { from: node.from + 2, to: end.from };
}

function foldComment(node, state) {
	const closed = state.sliceDoc(node.to - 2, node.to) === "*/";
	return { from: node.from + 2, to: closed ? node.to - 2 : node.to };
}

// -- Language ---------------------------------------------------------------

const configuredParser = parser.configure({
	props: [
		styleTags({
			LineComment: t.lineComment,
			BlockComment: t.blockComment,
			DocComment: t.docComment,
			"Integer Float": t.number,
			"String IndentedString ''": t.string,
			Escape: t.escape,
			"Interpolation/${ Interpolation/}": t.special(t.brace),
			"Path SearchPath": t.special(t.string),
			URI: t.url,
			Boolean: t.bool,
			Null: t.null,
			VariableName: t.variableName,
			FunctionName: t.function(t.variableName),
			"AttrPath/FunctionName": t.function(t.propertyName),
			BuiltinName: t.standard(t.variableName),
			"Apply/BuiltinName": t.standard(t.function(t.variableName)),
			Parameter: t.definition(t.variableName),
			"AttrName InheritedName": t.propertyName,
			BindingName: t.definition(t.propertyName),
			"LetExpression/Binding/AttrPath/BindingName": t.definition(
				t.variableName,
			),
			"FunctionBinding/AttrPath/BindingName": t.function(
				t.definition(t.variableName),
			),
			"if then else assert": t.controlKeyword,
			"let in rec with inherit": t.keyword,
			or: t.operatorKeyword,
			// An attribute that is named `or`.
			"AttrName/or BindingName/or InheritedName/or": t.propertyName,
			"FunctionName/or": t.function(t.propertyName),
			Operator: t.operator,
			Ellipsis: t.special(t.variableName),
			"=": t.definitionOperator,
			"( )": t.paren,
			"[ ]": t.squareBracket,
			"{ }": t.brace,
			".": t.derefOperator,
			", ;": t.separator,
			": @": t.punctuation,
		}),
		indentNodeProp.add({
			LetExpression: letIndent,
			"Function WithExpression AssertExpression": prefixIndent,
			IfExpression: ifIndent,
			"Binding FunctionBinding Inherit Formal": continuationIndent,
			"Apply Select HasAttribute UnaryExpression": continuationIndent,
			BinaryExpression: operatorIndent,
			"AttrSet Formals Interpolation": bracketIndent("}"),
			List: bracketIndent("]"),
			"Parenthesized InheritSource": bracketIndent(")"),
			IndentedString: indentedStringIndent,
			"String BlockComment DocComment": () => null,
		}),
		foldNodeProp.add({
			"AttrSet Formals List Parenthesized": foldInside,
			LetExpression: foldLet,
			IndentedString: foldIndentedString,
			"BlockComment DocComment": foldComment,
		}),
		// Lets bracket matching pair the keywords.
		NodeProp.closedBy.add({ let: ["in"] }),
		NodeProp.openedBy.add({ in: ["let"] }),
	],
});

export const nixLanguage = LRLanguage.define({
	name: "nix",
	parser: configuredParser,
	languageData: {
		commentTokens: { line: "#", block: { open: "/*", close: "*/" } },
		// `'` is not in here as it is part of names, such as `foldl'`.
		closeBrackets: { brackets: ["(", "[", "{", '"'] },
		indentOnInput: /^\s*(?:in|then|else|''|\)|\]|\})$/,
		wordChars: "-'",
	},
});

// -- Completion -------------------------------------------------------------

const options = (labels, type) => labels.map((label) => ({ label, type }));

const snippets = [
	["let", "let\n\t${name} = ${value};\nin\n${}", "let ... in"],
	["if", "if ${condition} then ${a} else ${b}", "if ... else"],
	["with", "with ${pkgs}; ${}", "scope"],
	["inherit", "inherit (${source}) ${names};", "from a set"],
	[
		"mkDerivation",
		'stdenv.mkDerivation {\n\tpname = "${name}";\n\tversion = "${version}";\n\n\tsrc = ${./.};\n\n\tbuildInputs = [ ${} ];\n}',
		"package",
	],
	["mkShell", "pkgs.mkShell {\n\tpackages = with pkgs; [\n\t\t${}\n\t];\n}", "shell"],
	[
		"mkOption",
		'lib.mkOption {\n\ttype = lib.types.${str};\n\tdefault = ${default};\n\tdescription = "${}";\n}',
		"module option",
	],
	[
		"module",
		"{ config, lib, pkgs, ... }:\n{\n\toptions = {\n\t\t${}\n\t};\n\n\tconfig = {\n\t\t${}\n\t};\n}",
		"NixOS module",
	],
	[
		"flake",
		'{\n\tdescription = "${description}";\n\n\tinputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";\n\n\toutputs = { self, nixpkgs }: {\n\t\t${}\n\t};\n}',
		"flake.nix",
	],
].map(([label, template, detail]) =>
	snippetCompletion(template, { label, detail, type: "keyword" }),
);

const wordOptions = [
	...options(keywords, "keyword"),
	...options(constants, "constant"),
	...options(globalFunctions, "function"),
	...options(["builtins", "lib", "pkgs"], "namespace"),
	...snippets,
];

const typeOptions = options(libTypes, "type");

const memberOptions = new Map([
	[
		"builtins",
		[
			...options(builtinFunctions, "function"),
			...options(builtinConstants, "constant"),
		],
	],
	[
		"lib",
		[
			...options(libFunctions, "function"),
			...options(libNamespaces, "namespace"),
		],
	],
	["types", typeOptions],
]);

const word = /^[\w'-]*$/;

const literals = new Set([
	"BlockComment",
	"DocComment",
	"Escape",
	"Float",
	"IndentedString",
	"Integer",
	"LineComment",
	"Path",
	"SearchPath",
	"String",
	"URI",
]);

// Names that are being introduced rather than used.
const definitions = new Set(["BindingName", "InheritedName", "Parameter"]);

export function nixComplete(context) {
	const node = syntaxTree(context.state).resolveInner(context.pos, -1);
	if (literals.has(node.name)) return null;

	const name = context.matchBefore(/[\w'-]*$/);
	const from = name ? name.from : context.pos;
	const result = (options) => ({ from, options, validFor: word });

	const before = context.state.sliceDoc(Math.max(0, from - 64), from);
	if (/(?:^|[^.])\.$/.test(before)) {
		// The last name before the dot decides: `lib.types.`, `pkgs.lib.`.
		const owner = /(?:^|[^\w'-])([a-z]+)\.$/.exec(before);
		const members = owner && memberOptions.get(owner[1]);
		return members ? result(members) : null;
	}

	if (from === context.pos && !context.explicit) return null;
	if (/^\d/.test(context.state.sliceDoc(from, context.pos))) return null;
	if (definitions.has(node.name)) return null;
	return result(wordOptions);
}

const nixCompletion = nixLanguage.data.of({ autocomplete: nixComplete });

export function nix() {
	return new LanguageSupport(nixLanguage, [nixCompletion]);
}

export const nixMode = {
	name: "nix",
	caption: "Nix",
	extensions: ["nix"],
	load: nix,
};
