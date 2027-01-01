import { snippetCompletion } from "@codemirror/autocomplete";
import {
	foldInside,
	foldNodeProp,
	indentNodeProp,
	LanguageSupport,
	LRLanguage,
	syntaxTree,
} from "@codemirror/language";
import { styleTags, tags as t } from "@lezer/highlight";
import { bracketIndent, lineIndent } from "./indent.js";
import {
	booleans,
	builtinFunctions,
	builtinTypes,
	commonMethods,
	keywords,
	modules,
	pragmas,
} from "./keywords.js";
import { parser } from "./parser.js";

// -- Folding ----------------------------------------------------------------

/** Folds what is below the first line of a node. */
function foldBelow(node, state) {
	const from = state.doc.lineAt(node.from).to;
	return from < node.to ? { from, to: node.to } : null;
}

/** Folds a body from its `:` or `=`. */
function foldBody(node) {
	return { from: node.from + 1, to: node.to };
}

/** Folds the indented part of a section or type definition. */
function foldBlock(node, state) {
	const block = node.getChild("Block");
	if (!block) return null;
	const from = state.doc.lineAt(node.from).to;
	return from < block.to ? { from, to: block.to } : null;
}

function foldTripleString(node, state) {
	const open = /^r?"""/i.exec(state.sliceDoc(node.from, node.from + 4));
	const isClosed = state.sliceDoc(node.to - 3, node.to) === '"""';
	return open && isClosed
		? { from: node.from + open[0].length, to: node.to - 3 }
		: null;
}

const foldComment = (size) => (node, state) =>
	state.sliceDoc(node.to - 1, node.to) === "#"
		? { from: node.from + size, to: node.to - size }
		: null;

// -- Language ---------------------------------------------------------------

const configuredParser = parser.configure({
	props: [
		styleTags({
			LineComment: t.lineComment,
			BlockComment: t.blockComment,
			"DocComment DocBlockComment": t.docComment,
			Number: t.number,
			Character: t.character,
			"String RawString TripleString FormatString": t.string,
			Escape: t.escape,
			"Interpolation/{ Interpolation/}": t.special(t.brace),
			FormatSpec: t.special(t.string),
			Boolean: t.bool,
			nil: t.null,
			Identifier: t.variableName,
			Result: t.self,
			FunctionName: t.function(t.variableName),
			MethodName: t.function(t.propertyName),
			BuiltinFunction: t.standard(t.function(t.variableName)),
			PropertyName: t.propertyName,
			TypeName: t.typeName,
			BuiltinType: t.standard(t.typeName),
			RoutineName: t.function(t.definition(t.variableName)),
			"VariableDefinition ParameterName": t.definition(t.variableName),
			"FieldName FieldList/Parameter/ParameterName": t.definition(
				t.propertyName,
			),
			EnumName: t.constant(t.variableName),
			TypeDefinitionName: t.definition(t.typeName),
			TypeParameterName: t.typeName,
			ModuleName: t.namespace,
			LabelName: t.labelName,
			PragmaName: t.annotation,
			"{. .}": t.meta,
			ExportMarker: t.modifier,
			"if elif else when case while for break continue return yield": t.controlKeyword,
			"try except finally raise discard block do defer": t.controlKeyword,
			"and or xor not in notin is isnot as of div mod shl shr":
				t.operatorKeyword,
			"OfBranch/of FieldBranch/of ForExpression/in": t.controlKeyword,
			"import include export from": t.moduleKeyword,
			"ImportStatement/as ImportStatement/except": t.moduleKeyword,
			"proc func method iterator converter template macro": t.definitionKeyword,
			"let var const using type concept enum object tuple": t.definitionKeyword,
			"ref ptr distinct static out asm bind mixin cast addr": t.keyword,
			// Names after a dot can be keywords.
			"PropertyName/addr PropertyName/not PropertyName/static PropertyName/type":
				t.propertyName,
			"PragmaName/cast PragmaName/static": t.annotation,
			Operator: t.operator,
			"=": t.definitionOperator,
			"( )": t.paren,
			"[ ]": t.squareBracket,
			"{ }": t.brace,
			".": t.derefOperator,
			", ;": t.separator,
			":": t.punctuation,
		}),
		indentNodeProp.add({
			"Program Block Body ExpressionStatement": lineIndent,
			"ImportStatement WhileStatement DeferStatement": lineIndent,
			"RoutineDeclaration VariableDeclaration TypeDeclaration": lineIndent,
			"Parenthesized Parameters TypeGroup TuplePattern": bracketIndent(")"),
			"Bracketed TypeArguments FieldList": bracketIndent("]"),
			"GenericParameters ModuleList": bracketIndent("]"),
			"Braced TypeConstraint TermPattern": bracketIndent("}"),
			Pragma: bracketIndent(".}"),
			// Their text is content, so its layout is left alone.
			"TripleString FormatString BlockComment DocBlockComment": () => null,
		}),
		foldNodeProp.add({
			Body: foldBody,
			"VariableDeclaration TypeDeclaration": foldBlock,
			"ObjectType EnumType TupleType ConceptType": foldBlock,
			CaseExpression: foldBelow,
			"Parenthesized Bracketed Braced Parameters": foldInside,
			TripleString: foldTripleString,
			BlockComment: foldComment(2),
			DocBlockComment: foldComment(3),
		}),
	],
});

export const nimLanguage = LRLanguage.define({
	name: "nim",
	parser: configuredParser,
	languageData: {
		commentTokens: { line: "#", block: { open: "#[", close: "]#" } },
		closeBrackets: {
			brackets: ["(", "[", "{", '"', '"""', "`"],
			stringPrefixes: ["r", "R", "fmt", "&"],
		},
		indentOnInput:
			/^\s*(?:[\])}]|\.\}|(?:else|except|finally):|(?:elif|except|of) )$/,
	},
});

// -- Completion -------------------------------------------------------------

const options = (labels, type) => labels.map((label) => ({ label, type }));

const snippets = [
	["proc", "proc ${name}(${params}): ${type} =\n\t${}", "declaration"],
	["func", "func ${name}(${params}): ${type} =\n\t${}", "pure declaration"],
	["iterator", "iterator ${name}(${params}): ${type} =\n\t${}", "declaration"],
	["template", "template ${name}(${params}): untyped =\n\t${}", "declaration"],
	["macro", "macro ${name}(${params}): untyped =\n\t${}", "declaration"],
	["if", "if ${condition}:\n\t${}", "block"],
	["ifelse", "if ${condition}:\n\t${}\nelse:\n\t${}", "if ... else"],
	["for", "for ${item} in ${items}:\n\t${}", "loop"],
	["fori", "for ${i} in 0 ..< ${n}:\n\t${}", "counting loop"],
	["while", "while ${condition}:\n\t${}", "loop"],
	["case", "case ${value}\nof ${pattern}:\n\t${}\nelse:\n\t${}", "case ... of"],
	["try", "try:\n\t${}\nexcept ${CatchableError} as e:\n\t${}", "try ... except"],
	["object", "type\n\t${Name} = object\n\t\t${field}: ${type}", "type"],
	["enum", "type\n\t${Name} = enum\n\t\t${}", "type"],
	["main", "when isMainModule:\n\t${}", "when isMainModule"],
].map(([label, template, detail]) =>
	snippetCompletion(template, { label, detail, type: "keyword" }),
);

const typeOptions = options(builtinTypes, "type");
const wordOptions = [
	...options(keywords, "keyword"),
	...options(booleans, "constant"),
	...options(["result"], "variable"),
	...options(builtinFunctions, "function"),
	...typeOptions,
	...snippets,
];
const methodOptions = options(commonMethods, "method");
const pragmaOptions = options(pragmas, "property");
const moduleOptions = options(["std", ...modules], "namespace");

const word = /^[\w\u{80}-\u{10ffff}]*$/u;

const literals = new Set([
	"BlockComment",
	"Character",
	"DocBlockComment",
	"DocComment",
	"Escape",
	"FormatSpec",
	"FormatString",
	"LineComment",
	"Number",
	"RawString",
	"String",
	"TripleString",
]);

// Names that are being introduced rather than used.
const definitions = new Set([
	"EnumName",
	"FieldName",
	"LabelName",
	"ParameterName",
	"RoutineName",
	"TypeDefinitionName",
	"TypeParameterName",
	"VariableDefinition",
]);

export function nimComplete(context) {
	const node = syntaxTree(context.state).resolveInner(context.pos, -1);
	if (literals.has(node.name)) return null;

	const name = context.matchBefore(/[\w\u{80}-\u{10ffff}]*$/u);
	const from = name ? name.from : context.pos;
	const result = (options) => ({ from, options, validFor: word });

	const before = context.state.sliceDoc(Math.max(0, from - 64), from);
	if (/(?:^|[^.{])\.$/.test(before)) return result(methodOptions);
	if (from === context.pos && !context.explicit) {
		return /\{\.$/.test(before) ? result(pragmaOptions) : null;
	}
	if (/^\d/.test(context.state.sliceDoc(from, context.pos))) return null;

	if (node.name === "PragmaName" || /\{\.\s*$/.test(before)) {
		return result(pragmaOptions);
	}
	if (node.name === "ModuleName" || /\b(?:import|from|include)\s+$/.test(before)) {
		return result(moduleOptions);
	}
	if (node.name === "TypeName" && node.parent.name !== "ExpressionStatement") {
		return result([...typeOptions, ...wordOptions]);
	}
	if (definitions.has(node.name)) return null;
	return result(wordOptions);
}

const nimCompletion = nimLanguage.data.of({ autocomplete: nimComplete });

export function nim() {
	return new LanguageSupport(nimLanguage, [nimCompletion]);
}

export const nimMode = {
	name: "nim",
	caption: "Nim",
	extensions: ["nim", "nims", "nimble"],
	load: nim,
};
