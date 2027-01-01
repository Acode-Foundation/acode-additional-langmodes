import { ContextTracker, ExternalTokenizer } from "@lezer/lr";
import {
	booleans,
	builtinTypes,
	keywords,
	specialFunctions,
} from "./keywords.js";
import * as terms from "./parser.terms.js";

const eof = -1;
const tab = 9;
const newlineChar = 10;
const carriageReturn = 13;
const space = 32;
const doubleQuote = 34;
const hash = 35;
const ampersand = 38;
const openParen = 40;
const closeParen = 41;
const star = 42;
const comma = 44;
const dot = 46;
const colon = 58;
const less = 60;
const equals = 61;
const greater = 62;
const upperR = 82;
const openBracket = 91;
const backslash = 92;
const closeBracket = 93;
const underscore = 95;
const backquote = 96;
const lowerR = 114;
const openBrace = 123;
const closeBrace = 125;
const tilde = 126;

const isDigit = (ch) => ch >= 48 && ch <= 57;
const isUpper = (ch) => ch >= 65 && ch <= 90;
const isLower = (ch) => ch >= 97 && ch <= 122;
const isLineEnd = (ch) =>
	ch === newlineChar || ch === carriageReturn || ch === eof;
const isBlank = (ch) => ch === space || ch === tab;
const isSpace = (ch) =>
	isBlank(ch) || ch === newlineChar || ch === carriageReturn;
const isCloser = (ch) =>
	ch === closeParen || ch === closeBracket || ch === closeBrace;

const unicodeOperators = new Set(
	[..."∙∘×★⊗⊘⊙⊛⊠⊡∩∧⊓±⊕⊖⊞⊟∪∨⊔"].map((char) => char.charCodeAt(0)),
);
const operatorChars = new Set([
	...[..."=+-*/<>@$~&%|!?^.:\\"].map((char) => char.charCodeAt(0)),
	...unicodeOperators,
]);

const isNameStart = (ch) =>
	isLower(ch) ||
	isUpper(ch) ||
	ch === underscore ||
	(ch > 127 && ch !== 0xfeff && !unicodeOperators.has(ch));
const isNameChar = (ch) => isNameStart(ch) || isDigit(ch);

/** The name that starts at `offset`, or an empty string. */
function readName(input, offset) {
	if (!isNameStart(input.peek(offset))) return "";
	let name = "";
	for (let ch; isNameChar((ch = input.peek(offset))); offset++) {
		name += String.fromCharCode(ch);
	}
	return name;
}

// -- Words ------------------------------------------------------------------

/** Only the first character of a name is case-sensitive: `isNot`, `not_in`. */
function normalize(name) {
	return name[0] + name.slice(1).replace(/_/g, "").toLowerCase();
}

const wordTerms = new Map([
	...builtinTypes.map((name) => [normalize(name), terms.builtinType]),
	...specialFunctions.map((name) => [normalize(name), terms.builtinFunction]),
	...booleans.map((name) => [name, terms.boolean]),
	...keywords.map((name) => [name, terms[`kw_${name}`]]),
	["result", terms.result],
]);

// By convention types, unlike everything else, are in PascalCase. A single
// letter is most likely a generic parameter.
const typeLike = /^[A-Z](?:[A-Z\d]*[a-z][A-Za-z\d]*)?$/;

export function specializeWord(name) {
	return (
		wordTerms.get(normalize(name)) ??
		(typeLike.test(name) ? terms.typeName : -1)
	);
}

// Keywords that cannot start the argument of a call.
const nonOperands = new Set([
	..."and as div in is isnot mod notin of or shl shr xor".split(" "),
	..."elif else except export finally from import include using".split(" "),
]);

// Continues the statement before it, even on a line of its own.
const continuations = new Set("do elif else except finally of".split(" "));

// Can only be the start of a statement when it is the first word of a line.
const declarations = new Set(
	"const converter func import let macro method template type var".split(" "),
);

/** Whether a `proc` at the current position is declared, rather than a value. */
function isNamed(input, word) {
	let offset = readName(input, 0).length;
	if (!["func", "iterator", "proc"].includes(word)) return false;
	while (isBlank(input.peek(offset))) offset++;
	return isNameStart(input.peek(offset)) || input.peek(offset) === backquote;
}

/**
 * Whether `word` starts a declaration that cannot be here, because something
 * before it is incomplete. A `newline` makes the parser give up on that first.
 */
function isMisplaced(input, stack, word) {
	// Where a converter can be declared, any other statement can start as well.
	if (isNamed(input, word)) return !stack.canShift(terms.kw_converter);
	return declarations.has(word) && !stack.canShift(terms[`kw_${word}`]);
}

// -- Layout -----------------------------------------------------------------

const inBlock = 0;
const inInline = 1;
const inBracket = 2;
const inFormat = 3;

/**
 * What encloses a position: an indented block, a body on a single line, a
 * bracket, or an interpolated string. `indent` is the column of the innermost
 * indented block, which decides where a statement ends.
 */
class Layout {
	constructor(parent, kind, indent, quotes = 0, raw = false) {
		this.parent = parent;
		this.kind = kind;
		this.indent = indent;
		this.quotes = quotes;
		this.raw = raw;
		this.hash =
			((parent ? (parent.hash * 31) | 0 : 0) +
				indent * 16 +
				kind * 4 +
				(quotes === 3 ? 2 : 0) +
				(raw ? 1 : 0)) |
			0;
	}

	/** Whether brackets surround the blocks at this position. */
	get isNested() {
		let layout = this;
		while (layout && layout.kind < inBracket) layout = layout.parent;
		return layout != null;
	}
}

/**
 * The column of the token at the current position when that is the first one on
 * its line, and -1 otherwise.
 */
function lineColumn(input) {
	let offset = -1;
	while (isBlank(input.peek(offset))) offset--;
	const before = input.peek(offset);
	if (!isLineEnd(before) && before !== 0xfeff) return -1;
	return column(input, offset + 1, 0);
}

/** Counts the columns from `from`, the start of a line, up to `to`. */
function column(input, from, to) {
	let result = 0;
	for (let offset = from; offset < to; offset++) {
		result = input.peek(offset) === tab ? (result | 7) + 1 : result + 1;
	}
	return result;
}

/**
 * Whether the line before ends with an operator, whose right side is on this
 * one. Lines with a comment do not count: theirs may end with anything.
 */
function followsOperator(input) {
	let offset = -1;
	while (isBlank(input.peek(offset))) offset--;
	if (input.peek(offset) === eof) return false;
	while (input.peek(offset) !== eof && isSpace(input.peek(offset))) offset--;
	const last = input.peek(offset);
	if (!operatorChars.has(last) || last === star || last === equals) return false;
	for (; !isLineEnd(input.peek(offset)); offset--) {
		if (input.peek(offset) === hash) return false;
	}
	return true;
}

const bracketOpeners = new Set([
	terms.pragmaOpen,
	terms.interpolationOpen,
	terms.openParen,
	terms.openBracket,
	terms.openBrace,
]);

const closedByReduction = new Set([
	terms.indentedBlock,
	terms.tupleBlock,
	terms.typeBlock,
	terms.variableBlock,
	terms.fieldBlock,
	terms.enumBlock,
	terms.inlineBlock,
	terms.inlineField,
	terms.Braced,
	terms.Bracketed,
	terms.FieldList,
	terms.FormatString,
	terms.GenericParameters,
	terms.Interpolation,
	terms.ModuleList,
	terms.Parameters,
	terms.Parenthesized,
	terms.Pragma,
	terms.TermPattern,
	terms.TuplePattern,
	terms.TypeArguments,
	terms.TypeConstraint,
	terms.TypeGroup,
]);

export const trackLayout = new ContextTracker({
	start: new Layout(null, inBlock, 0),
	// Leaving a layout when its node is finished, rather than at the closing
	// token, also works for nodes that error recovery cuts short.
	reduce(layout, term) {
		return closedByReduction.has(term) && layout.parent
			? layout.parent
			: layout;
	},
	shift(layout, term, _stack, input) {
		if (term === terms.indent) {
			return new Layout(layout, inBlock, lineColumn(input));
		}
		if (term === terms.inlineStart) {
			return new Layout(layout, inInline, layout.indent);
		}
		if (term === terms.formatOpen) {
			const quotes = input.peek(1) === doubleQuote ? 3 : 1;
			const raw = input.peek(-1) !== ampersand;
			return new Layout(layout, inFormat, layout.indent, quotes, raw);
		}
		if (bracketOpeners.has(term)) {
			return new Layout(layout, inBracket, layout.indent);
		}
		return layout;
	},
	hash: (layout) => layout.hash,
});

/** The column of the first token after the line break at `offset`, or -1. */
function nextLineColumn(input, offset) {
	for (;;) {
		while (isBlank(input.peek(offset))) offset++;
		if (input.peek(offset) === hash) {
			while (!isLineEnd(input.peek(offset))) offset++;
		}
		if (!isLineEnd(input.peek(offset)) || input.peek(offset) === eof) break;
		offset++;
	}
	let start = offset;
	while (isBlank(input.peek(start - 1))) start--;
	return isLineEnd(input.peek(start - 1)) ? column(input, start, offset) : -1;
}

/** Whether a body ends before the comma at the current position. */
function endsAtComma(input, layout) {
	if (!layout.isNested) return false;
	if (layout.kind === inInline) return true;
	const next = nextLineColumn(input, 1);
	return next >= 0 && next < layout.indent;
}

export const layout = new ExternalTokenizer(
	(input, stack) => {
		const { next } = input;
		if (isSpace(next) || next === hash) return;
		const layout = stack.context;
		const inBody = layout.kind < inBracket && layout.parent != null;

		const atCloser =
			next === eof ||
			isCloser(next) ||
			(next === dot && input.peek(1) === closeBrace);
		if (atCloser) {
			if (stack.canShift(terms.emptyBody)) input.acceptToken(terms.emptyBody);
			else if (inBody && (next === eof || layout.isNested)) {
				input.acceptToken(terms.dedent);
			}
			return;
		}
		if (next === comma) {
			if (inBody && endsAtComma(input, layout)) {
				input.acceptToken(terms.dedent);
			}
			return;
		}

		const indent = lineColumn(input);
		const word = isNameStart(next) ? normalize(readName(input, 0)) : "";

		if (indent >= 0) {
			if (indent > layout.indent) {
				if (stack.canShift(terms.indent)) {
					input.acceptToken(terms.indent);
					return;
				}
			} else if (stack.canShift(terms.emptyBody)) {
				input.acceptToken(terms.emptyBody);
				return;
			} else if (
				layout.kind === inInline ||
				(layout.kind === inBlock && indent < layout.indent)
			) {
				input.acceptToken(terms.dedent);
				return;
			} else if (layout.kind >= inBracket) {
				// Most likely a bracket that is still to be closed.
				if (isMisplaced(input, stack, word)) input.acceptToken(terms.newline);
			} else if (
				!continuations.has(word) &&
				(stack.canShift(terms.newline) || isMisplaced(input, stack, word)) &&
				!followsOperator(input)
			) {
				input.acceptToken(terms.newline);
				return;
			}
		}

		if (stack.canShift(terms.inlineStart)) {
			input.acceptToken(terms.inlineStart);
			return;
		}

		if (!continuations.has(word)) return;
		const isBranch = word === "of" && stack.canShift(terms.caseOf);
		const isOperator = word === "of" && indent < 0;
		if (isBranch && !(isOperator && stack.canShift(terms.kw_of))) {
			input.acceptToken(terms.caseOf, 2);
		} else if (
			inBody &&
			!((word !== "of" || isOperator) && stack.canShift(terms[`kw_${word}`]))
		) {
			input.acceptToken(terms.dedent);
		}
	},
	{ contextual: true },
);

// -- Comments ---------------------------------------------------------------

/** Skips a comment that can contain others, or the rest of the input. */
function skipBlockComment(input, isDoc) {
	let depth = 0;
	while (input.next !== eof) {
		const { next } = input;
		if (next === hash && input.peek(1) === openBracket) {
			depth++;
			input.advance(2);
		} else if (next === closeBracket && input.peek(1) === hash) {
			input.advance(2);
			if (--depth > 0) continue;
			if (!isDoc) return;
			if (input.next === hash) {
				input.advance();
				return;
			}
		} else {
			input.advance();
		}
	}
}

export const comments = new ExternalTokenizer((input) => {
	if (input.next !== hash) return;
	const isDoc = input.peek(1) === hash;
	if (input.peek(isDoc ? 2 : 1) === openBracket) {
		if (isDoc) input.advance();
		skipBlockComment(input, isDoc);
		input.acceptToken(isDoc ? terms.DocBlockComment : terms.BlockComment);
		return;
	}
	while (!isLineEnd(input.next)) input.advance();
	// Longer runs of `#` are separator lines.
	input.acceptToken(isDoc ? terms.DocComment : terms.LineComment);
});

// -- Strings ----------------------------------------------------------------

const quotesAt = (input, offset) => {
	if (input.peek(offset) !== doubleQuote) return 0;
	return input.peek(offset + 1) === doubleQuote &&
		input.peek(offset + 2) === doubleQuote
		? 3
		: 1;
};

/** `"""` ends a string, except for quotes that are followed by another one. */
const isTripleEnd = (input, offset) =>
	quotesAt(input, offset) === 3 && input.peek(offset + 3) !== doubleQuote;

/** Whether the string at the current position is one of `strformat`. */
function isFormatted(input) {
	if (input.peek(-1) === ampersand) {
		// `&"{x}"`, but not the concatenation `a&"{x}"`.
		const before = input.peek(-2);
		return !operatorChars.has(before) && !isNameChar(before) && !isCloser(before)
			&& before !== doubleQuote;
	}
	return (
		input.peek(-1) === 116 &&
		input.peek(-2) === 109 &&
		input.peek(-3) === 102 &&
		!isNameChar(input.peek(-4))
	);
}

export const strings = new ExternalTokenizer((input, stack) => {
	const hasPrefix =
		(input.next === lowerR || input.next === upperR) &&
		input.peek(1) === doubleQuote;
	if (!hasPrefix && input.next !== doubleQuote) return;
	const quotes = quotesAt(input, hasPrefix ? 1 : 0);
	const isCall = !hasPrefix && isNameChar(input.peek(-1));

	if (!hasPrefix && isFormatted(input) && stack.canShift(terms.formatOpen)) {
		input.acceptToken(terms.formatOpen, quotes);
		return;
	}
	if (quotes === 3) {
		input.advance(hasPrefix ? 4 : 3);
		while (input.next !== eof && !isTripleEnd(input, 0)) input.advance();
		if (input.next !== eof) input.advance(3);
		input.acceptToken(terms.TripleString);
	} else if (hasPrefix || isCall) {
		// `name"text"` is a call with a raw string.
		input.advance(hasPrefix ? 2 : 1);
		while (!isLineEnd(input.next)) {
			const isQuote = input.next === doubleQuote;
			input.advance();
			if (!isQuote) continue;
			if (input.next !== doubleQuote) break;
			input.advance();
		}
		input.acceptToken(terms.RawString);
	}
});

export const stringEnd = new ExternalTokenizer((input) => {
	if (isLineEnd(input.next)) input.acceptToken(terms.lineBreak);
});

/**
 * Whether the `{` at `offset` is closed before the line or the string ends.
 * Without this check, a brace that was just typed would take in what follows.
 */
function isInterpolation(input, offset, quotes) {
	let depth = 0;
	const start = offset;
	for (; ; offset++) {
		const ch = input.peek(offset);
		if (isLineEnd(ch)) return false;
		if (quotes === 3 ? isTripleEnd(input, offset) : ch === doubleQuote) {
			return false;
		}
		if (ch === openBrace) depth++;
		else if (ch === closeBrace && --depth === 0) return offset > start + 1;
	}
}

export const formatParts = new ExternalTokenizer(
	(input, stack) => {
		const { kind, quotes, raw } = stack.context;
		if (kind !== inFormat) return;
		let length = 0;
		const accept = (term, size) => {
			if (length) input.acceptToken(terms.formatText);
			else input.acceptToken(term, size);
		};
		for (; ; length++) {
			const { next } = input;
			const after = input.peek(1);
			if (next === eof || (quotes === 1 && isLineEnd(next))) {
				return accept(terms.formatClose, 0);
			}
			if (next === doubleQuote) {
				if (quotes === 3) {
					if (isTripleEnd(input, 0)) return accept(terms.formatClose, 3);
				} else if (raw && after === doubleQuote) {
					return accept(terms.FormatEscape, 2);
				} else {
					return accept(terms.formatClose, 1);
				}
			} else if (next === backslash && !raw && quotes === 1) {
				if (!isLineEnd(after)) return accept(terms.FormatEscape, 2);
			} else if ((next === openBrace || next === closeBrace) && after === next) {
				return accept(terms.FormatEscape, 2);
			} else if (next === openBrace && isInterpolation(input, 0, quotes)) {
				return accept(terms.interpolationOpen, 1);
			}
			input.advance();
		}
	},
	{ contextual: true },
);

/** The `:>5.2f` of `{x:>5.2f}`. */
export const formatSpec = new ExternalTokenizer((input, stack) => {
	if (input.next !== colon || !stack.canShift(terms.FormatSpec)) return;
	while (input.next !== closeBrace && !isLineEnd(input.next)) input.advance();
	input.acceptToken(terms.FormatSpec);
});

// -- Pragmas ----------------------------------------------------------------

export const pragmas = new ExternalTokenizer((input, stack) => {
	if (input.next === openBrace) {
		if (input.peek(1) === dot && input.peek(2) !== dot) {
			input.acceptToken(terms.pragmaOpen, 2);
		}
	} else if (input.next === dot && input.peek(1) === closeBrace) {
		input.acceptToken(terms.pragmaClose, 2);
	} else if (input.next === closeBrace && stack.canShift(terms.pragmaClose)) {
		input.acceptToken(terms.pragmaClose, 1);
	}
});

// -- Calls ------------------------------------------------------------------

/** The offset after the bracket that closes the one at `offset`, or -1. */
function skipBrackets(input, offset) {
	let depth = 0;
	for (let end = offset + 200; offset < end; offset++) {
		const ch = input.peek(offset);
		if (isLineEnd(ch) || ch === doubleQuote) return -1;
		if (ch === openBracket) depth++;
		else if (ch === closeBracket && --depth === 0) return offset + 1;
	}
	return -1;
}

/** Whether an operand, and not an operator, starts at `offset`. */
function startsOperand(input, offset) {
	const ch = input.peek(offset);
	if (isNameStart(ch)) {
		return !nonOperands.has(normalize(readName(input, offset)));
	}
	if (isDigit(ch) || ch === doubleQuote || ch === 39 || ch === backquote) {
		return true;
	}
	if (ch === openParen || ch === openBracket) return true;
	if (ch === openBrace) return input.peek(offset + 1) !== dot;
	if (ch === dot || ch === colon || ch === equals) return false;
	// `a -b` passes `-b` to `a`, while `a - b` and `a-b` are subtractions.
	while (operatorChars.has(input.peek(offset))) offset++;
	const after = input.peek(offset);
	return operatorChars.has(ch) && !isBlank(after) && !isLineEnd(after);
}

/**
 * A name that is followed by its arguments: `f(x)`, `f[T](x)`, `f"x"` or, in
 * the command syntax, `f x`.
 */
export const calls = new ExternalTokenizer((input, stack) => {
	if (!isNameStart(input.next) || !stack.canShift(terms.callName)) return;
	const name = readName(input, 0);
	// Any word can be the name of a method.
	const isMethod = input.peek(-1) === dot && input.peek(-2) !== dot;
	if (!isMethod && specializeWord(name) >= 0) return;

	let offset = name.length;
	const next = input.peek(offset);
	let isCall = next === openParen || next === doubleQuote;
	if (next === openBracket) {
		offset = skipBrackets(input, offset);
		isCall = offset > 0 && input.peek(offset) === openParen;
	} else if (isBlank(next)) {
		while (isBlank(input.peek(offset))) offset++;
		isCall = startsOperand(input, offset);
	}
	if (isCall) input.acceptToken(terms.callName, name.length);
});

// -- Operators --------------------------------------------------------------

export const operators = new ExternalTokenizer((input, stack) => {
	const { next } = input;
	if (!operatorChars.has(next)) return;
	const after = input.peek(1);
	if (next === star && stack.canShift(terms.ExportMarker)) {
		input.acceptToken(terms.ExportMarker, 1);
		return;
	}
	if (next === dot && !operatorChars.has(after)) return;
	if (next === colon && after !== colon && after !== equals) return;
	// `=-1` is meant to be `= -1`, although Nim reads it as an operator.
	if (next === equals && ![equals, greater, less, tilde].includes(after)) {
		return;
	}
	input.advance();
	while (operatorChars.has(input.next) && input.next !== colon) {
		if (input.next === dot && input.peek(1) === closeBrace) break;
		input.advance();
	}
	input.acceptToken(terms.Operator);
});
