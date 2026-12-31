import { ExternalTokenizer } from "@lezer/lr";
import {
	closeBracket,
	dash,
	eof,
	equals,
	hash,
	isLineEnd,
	isNameChar,
	isNameStart,
	isWhitespace,
	openBracket,
} from "./chars.js";
import {
	globalFunctions,
	globalVariables,
	keywords,
	libraryFunctions,
} from "./keywords.js";
import {
	assignedFunction,
	BlockComment,
	builtin,
	DocComment,
	LongString,
	Shebang,
	unterminated,
} from "./parser.terms.js";

// -- Built-in names ---------------------------------------------------------

const builtinNames = new Set([
	...globalFunctions,
	...globalVariables,
	...Object.keys(libraryFunctions),
]);

export function specializeBuiltin(name) {
	return builtinNames.has(name) ? builtin : -1;
}

// -- Long brackets ----------------------------------------------------------

/**
 * Returns the number of `=` in the long bracket (`[[`, `[=[`, ...) that opens
 * at `offset`, or -1 when there is none.
 */
function longBracketLevel(input, offset) {
	if (input.peek(offset) !== openBracket) return -1;
	let level = 0;
	while (input.peek(offset + 1 + level) === equals) level++;
	return input.peek(offset + 1 + level) === openBracket ? level : -1;
}

/** Moves past the closing bracket of `level`, or to the end of the input. */
function skipLongBracket(input, level) {
	while (input.next !== eof) {
		if (input.next !== closeBracket) {
			input.advance();
			continue;
		}
		input.advance();
		let count = 0;
		while (input.next === equals) {
			count++;
			input.advance();
		}
		// A `]` of the wrong level may itself start the closing bracket.
		if (count === level && input.next === closeBracket) {
			input.advance();
			return;
		}
	}
}

export const longString = new ExternalTokenizer((input) => {
	const level = longBracketLevel(input, 0);
	if (level < 0) return;
	input.advance(level + 2);
	skipLongBracket(input, level);
	input.acceptToken(LongString);
});

// -- Comments ---------------------------------------------------------------

/** Lua ignores a first line that starts with `#`, whatever follows it. */
export const shebang = new ExternalTokenizer((input) => {
	if (input.next !== hash || input.pos !== 0) return;
	while (!isLineEnd(input.next)) input.advance();
	input.acceptToken(Shebang);
});

export const comments = new ExternalTokenizer((input) => {
	if (input.next !== dash || input.peek(1) !== dash) return;
	const level = longBracketLevel(input, 2);
	if (level >= 0) {
		input.advance(level + 4);
		skipLongBracket(input, level);
		input.acceptToken(BlockComment);
	} else if (input.peek(2) === dash && input.peek(3) !== dash) {
		// `----` and longer are separator lines rather than annotations.
		while (!isLineEnd(input.next)) input.advance();
		input.acceptToken(DocComment);
	}
});

// -- Strings ----------------------------------------------------------------

export const stringEnd = new ExternalTokenizer((input) => {
	if (isLineEnd(input.next)) input.acceptToken(unterminated);
});

// -- Function names ---------------------------------------------------------

const reservedWords = new Set(keywords);
const functionWord = "function";

function skipWhitespace(input, offset) {
	while (isWhitespace(input.peek(offset))) offset++;
	return offset;
}

/**
 * Recognizes the name in `name = function`, which declares a function just as
 * `function name` does, as a variable, a member (`M.name`) or a table field.
 */
export const assignedFunctionName = new ExternalTokenizer((input) => {
	if (!isNameStart(input.next)) return;
	let length = 1;
	while (isNameChar(input.peek(length))) length++;

	let offset = skipWhitespace(input, length);
	if (input.peek(offset) !== equals) return;
	offset = skipWhitespace(input, offset + 1);
	for (let i = 0; i < functionWord.length; i++) {
		if (input.peek(offset + i) !== functionWord.charCodeAt(i)) return;
	}
	if (isNameChar(input.peek(offset + functionWord.length))) return;

	let name = "";
	for (let i = 0; i < length; i++) name += String.fromCharCode(input.peek(i));
	if (!reservedWords.has(name)) input.acceptToken(assignedFunction, length);
});
