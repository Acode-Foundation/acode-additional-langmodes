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
import { NodeProp, parseMixed } from "@lezer/common";
import { styleTags, tags as t } from "@lezer/highlight";
import { parser as annotationParser } from "./annotation/parser.js";
import {
	contextualKeywords,
	globalFunctions,
	globalVariables,
	keywords,
	libraryConstants,
	libraryFunctions,
	stringMethods,
} from "./keywords.js";
import { parser } from "./parser.js";

// -- Indentation ------------------------------------------------------------

const closingKeyword = /^\s*(?:end|else|elseif|until)\b/;
const headerKeyword = /^\s*(do|then)\b/;

/**
 * Contents of a block go one unit in. Its closing keyword lines up with the
 * line that opened it, as does a `do` or `then` on a line of its own.
 */
function blockIndent(context) {
	if (closingKeyword.test(context.textAfter)) return context.baseIndent;
	const header = headerKeyword.exec(context.textAfter);
	if (header) {
		// Only the first `do` of a loop belongs to the loop itself; later ones
		// are statements in its body.
		const first = context.node.getChild(header[1]);
		const isHeader =
			context.node.name !== "DoStatement" && first?.from >= context.pos;
		if (isHeader) return context.baseIndent;
	}
	return context.baseIndent + context.unit;
}

/** Statements and call chains that continue on the next line. */
function continuationIndent(context) {
	if (closingKeyword.test(context.textAfter)) return context.continue();
	return context.baseIndent + context.unit;
}

/**
 * The operands of a chain like `a and b and c` line up: with the first one when
 * that starts its line, and otherwise one unit in from the line it is on.
 */
function operatorIndent(context) {
	if (closingKeyword.test(context.textAfter)) return context.continue();
	let chain = context.node;
	while (chain.parent?.name === "BinaryExpression") chain = chain.parent;
	const line = context.state.doc.lineAt(chain.from);
	const startsLine = !line.text.slice(0, chain.from - line.from).trim();
	const base = context.baseIndentFor(chain);
	return startsLine ? base : base + context.unit;
}

// Lua code conventionally indents bracketed content by one unit instead of
// aligning it with the first item.
const bracketIndent = (closing) => delimitedIndent({ closing, align: false });

// -- Folding ----------------------------------------------------------------

/**
 * Folds from the end of `header` up to the keyword that ends the block. A
 * following `else` or `elseif` branch stays visible on its own line.
 */
function foldBody(header, end, state) {
	if (!header || !end || end.type.isError) return null;
	let to = end.from;
	if (end.name === "ElseIfClause" || end.name === "ElseClause") {
		const line = state.doc.lineAt(end.from);
		if (!line.text.slice(0, end.from - line.from).trim()) to = line.from - 1;
	}
	return header.to < to ? { from: header.to, to } : null;
}

const foldAfter = (header, closing) => (node, state) =>
	foldBody(node.getChild(header), node.getChild(closing), state);

function foldIf(node, state) {
	const end =
		node.getChild("ElseIfClause") ||
		node.getChild("ElseClause") ||
		node.getChild("end");
	return foldBody(node.getChild("then"), end, state);
}

const foldBranch = (header) => (node, state) =>
	foldBody(node.getChild(header), node.nextSibling, state);

/**
 * Leaves `foo(function()` to the fold of the function, so that the arguments
 * only fold as a whole when they start on their own line.
 */
function foldArguments(node, state) {
	const first = node.firstChild?.nextSibling;
	if (!first || first.from <= state.doc.lineAt(node.from).to) return null;
	return foldInside(node);
}

/** Folds the text between the long brackets of a string or comment. */
function foldLongBracket(node, state) {
	const text = state.sliceDoc(node.from, node.to);
	const open = /^(?:--)?\[(=*)\[/.exec(text);
	const close = open && `]${open[1]}]`;
	if (!open || !text.endsWith(close)) return null;
	return { from: node.from + open[0].length, to: node.to - close.length };
}

// -- Language ---------------------------------------------------------------

const configuredAnnotationParser = annotationParser.configure({
	props: [
		styleTags({
			"DocComment DocText": t.docComment,
			DocTag: t.annotation,
			DocName: t.variableName,
			DocType: t.typeName,
		}),
	],
});

const configuredParser = parser.configure({
	wrap: parseMixed((node) =>
		node.name === "DocComment" ? { parser: configuredAnnotationParser } : null,
	),
	props: [
		styleTags({
			Shebang: t.meta,
			LineComment: t.lineComment,
			BlockComment: t.blockComment,
			Number: t.number,
			"String LongString": t.string,
			Escape: t.escape,
			Boolean: t.bool,
			Nil: t.null,
			Vararg: t.special(t.variableName),
			Identifier: t.variableName,
			Self: t.self,
			BuiltinName: t.standard(t.variableName),
			VariableDefinition: t.definition(t.variableName),
			PropertyName: t.propertyName,
			"Field/PropertyName": t.definition(t.propertyName),
			FunctionName: t.function(t.definition(t.variableName)),
			MethodName: t.function(t.propertyName),
			"CallExpression/Identifier": t.function(t.variableName),
			"CallExpression/BuiltinName": t.standard(t.function(t.variableName)),
			"CallExpression/MemberExpression/PropertyName": t.function(
				t.propertyName,
			),
			LabelName: t.labelName,
			AttributeName: t.modifier,
			"break do else elseif end for goto if in repeat return then until while":
				t.controlKeyword,
			"function global local": t.definitionKeyword,
			"FunctionDeclaration/end FunctionExpression/end": t.definitionKeyword,
			"and not or": t.operatorKeyword,
			ArithOp: t.arithmeticOperator,
			BitOp: t.bitwiseOperator,
			CompareOp: t.compareOperator,
			"ConcatOp LengthOp Wildcard": t.operator,
			"=": t.definitionOperator,
			"( )": t.paren,
			"[ ]": t.squareBracket,
			"{ }": t.brace,
			". :": t.derefOperator,
			", ;": t.separator,
			"::": t.punctuation,
		}),
		indentNodeProp.add({
			"DoStatement WhileStatement RepeatStatement ForStatement": blockIndent,
			"IfStatement ElseIfClause ElseClause": blockIndent,
			"FunctionDeclaration FunctionExpression": blockIndent,
			"VariableDeclaration Assignment ReturnStatement": continuationIndent,
			"MemberExpression MethodCall Field": continuationIndent,
			BinaryExpression: operatorIndent,
			"Parameters Arguments Parenthesized": bracketIndent(")"),
			Table: bracketIndent("}"),
			// Their text is content, so its layout is left alone.
			"LongString BlockComment": () => null,
		}),
		foldNodeProp.add({
			"DoStatement WhileStatement ForStatement": foldAfter("do", "end"),
			RepeatStatement: foldAfter("repeat", "until"),
			IfStatement: foldIf,
			ElseIfClause: foldBranch("then"),
			ElseClause: foldBranch("else"),
			"FunctionDeclaration FunctionExpression": foldAfter("Parameters", "end"),
			Arguments: foldArguments,
			Table: foldInside,
			"LongString BlockComment": foldLongBracket,
		}),
		// Lets bracket matching pair the block keywords.
		NodeProp.closedBy.add({
			"do function if": ["end"],
			repeat: ["until"],
		}),
		NodeProp.openedBy.add({
			end: ["do", "function", "if"],
			until: ["repeat"],
		}),
	],
});

export const luaLanguage = LRLanguage.define({
	name: "lua",
	parser: configuredParser,
	languageData: {
		commentTokens: { line: "--", block: { open: "--[[", close: "]]" } },
		closeBrackets: { brackets: ["(", "[", "{", '"', "'"] },
		indentOnInput: /^\s*(?:end|else|elseif|until|do|then|\)|\]|\})$/,
	},
});

// -- Completion -------------------------------------------------------------

const options = (labels, type) => labels.map((label) => ({ label, type }));

const snippets = [
	["function", "function ${name}(${params})\n\t${}\nend", "declaration"],
	["local function", "local function ${name}(${params})\n\t${}\nend", ""],
	["if", "if ${condition} then\n\t${}\nend", "block"],
	["ifelse", "if ${condition} then\n\t${}\nelse\n\t${}\nend", "if ... else"],
	["for", "for ${i} = ${1}, ${10} do\n\t${}\nend", "numeric loop"],
	["forp", "for ${key}, ${value} in pairs(${table}) do\n\t${}\nend", "pairs loop"],
	[
		"fori",
		"for ${index}, ${value} in ipairs(${table}) do\n\t${}\nend",
		"ipairs loop",
	],
	["while", "while ${condition} do\n\t${}\nend", "loop"],
	["repeat", "repeat\n\t${}\nuntil ${condition}", "loop"],
].map(([label, template, detail]) =>
	snippetCompletion(template, { label, detail, type: "keyword" }),
);

const wordOptions = [
	...options([...keywords, ...contextualKeywords], "keyword"),
	...options(globalFunctions, "function"),
	...options([...globalVariables, "self"], "variable"),
	...options(Object.keys(libraryFunctions), "namespace"),
	...snippets,
];

const memberOptions = new Map(
	Object.entries(libraryFunctions).map(([library, functions]) => [
		library,
		[
			...options(functions, "function"),
			...options(libraryConstants[library] ?? [], "constant"),
		],
	]),
);

const methodOptions = options(stringMethods, "method");
const attributeOptions = options(["close", "const"], "keyword");
const localFunctionOption = options(["function"], "keyword");

const word = /^[\w\u{a1}-\u{10ffff}]*$/u;

const literals = new Set([
	"BlockComment",
	"DocComment",
	"DocName",
	"DocTag",
	"DocText",
	"DocType",
	"Escape",
	"LineComment",
	"LongString",
	"Number",
	"Shebang",
	"String",
]);

export function luaComplete(context) {
	const node = syntaxTree(context.state).resolveInner(context.pos, -1);
	if (literals.has(node.name)) return null;

	const name = context.matchBefore(/[\w\u{a1}-\u{10ffff}]*$/u);
	const from = name ? name.from : context.pos;
	const result = (options) => ({ from, options, validFor: word });

	// `.` and `:` accept member names only, except in `..` and `::`.
	const before = context.state.sliceDoc(Math.max(0, from - 64), from);
	if (/(?:^|[^.])\.$/.test(before)) {
		const library = /(?:^|[^\w.:])(\w+)\.$/.exec(before);
		const members = library && memberOptions.get(library[1]);
		return members ? result(members) : null;
	}
	if (/(?:^|[^:]):$/.test(before)) {
		// The name in `function object:name` is a new one.
		return node.name === "FunctionName" || /\bfunction\s+[\w.]+:$/.test(before)
			? null
			: result(methodOptions);
	}

	if (from === context.pos && !context.explicit) return null;
	if (/^\d/.test(context.state.sliceDoc(from, context.pos))) return null;

	// Names that are being introduced rather than used.
	if (/\blocal\s+$/.test(before)) return result(localFunctionOption);
	if (node.name === "AttributeName") return result(attributeOptions);
	if (
		node.name === "VariableDefinition" ||
		node.name === "LabelName" ||
		(node.name === "FunctionName" && node.parent.name === "FunctionPath")
	) {
		return null;
	}
	return result(wordOptions);
}

const luaCompletion = luaLanguage.data.of({ autocomplete: luaComplete });

export function lua() {
	return new LanguageSupport(luaLanguage, [luaCompletion]);
}

// Acode ships a legacy stream mode for Lua; `replaces` registers this one as
// "lua-enhanced" next to it and promotes it to the canonical name once Acode
// drops the legacy mode.
export const luaMode = {
	name: "lua",
	caption: "Lua",
	replaces: true,
	extensions: ["lua"],
	load: lua,
};
