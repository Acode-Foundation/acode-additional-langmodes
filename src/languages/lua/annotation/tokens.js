import { ExternalTokenizer } from "@lezer/lr";
import {
	at,
	backslash,
	backtick,
	closeBrace,
	closeBracket,
	closeParen,
	colon,
	comma,
	dot,
	doubleQuote,
	greaterThan,
	isBlank,
	isLineEnd,
	isNameChar,
	isNameStart,
	lessThan,
	openBrace,
	openBracket,
	openParen,
	pipe,
	question,
	singleQuote,
} from "../chars.js";
import {
	blank,
	DocName,
	DocText,
	DocType,
	otherTag,
	paramTag,
	typeTag,
} from "./parser.terms.js";

const paramTags = new Set(["cast", "field", "generic", "param"]);
const typeTags = new Set([
	"alias",
	"class",
	"enum",
	"operator",
	"overload",
	"return",
	"type",
	"vararg",
]);

const closers = new Map([
	[openParen, closeParen],
	[openBracket, closeBracket],
	[openBrace, closeBrace],
	[lessThan, greaterThan],
]);

function skipBlanks(input, offset) {
	while (isBlank(input.peek(offset))) offset++;
	return offset;
}

/** Returns the offset just past the quoted text that starts at `offset`. */
function scanQuoted(input, offset) {
	const quote = input.peek(offset++);
	for (;;) {
		const ch = input.peek(offset);
		if (isLineEnd(ch)) return offset;
		offset++;
		if (ch === quote) return offset;
		if (ch === backslash && !isLineEnd(input.peek(offset))) offset++;
	}
}

/**
 * Returns the length of the annotation type at the current position. A type
 * ends at the first blank that is not inside brackets, next to a `|`, or after
 * the `:` of a function's return type.
 */
function scanType(input) {
	const open = [];
	let offset = 0;
	let previous = 0;
	for (;;) {
		const ch = input.peek(offset);
		if (isLineEnd(ch)) return offset;
		if (isBlank(ch)) {
			const next = skipBlanks(input, offset);
			const following = input.peek(next);
			if (isLineEnd(following)) return offset;
			const continues =
				open.length > 0 ||
				following === pipe ||
				previous === pipe ||
				previous === colon;
			if (!continues) return offset;
			offset = next;
			continue;
		}
		if (ch === doubleQuote || ch === singleQuote || ch === backtick) {
			offset = scanQuoted(input, offset);
		} else {
			if (closers.has(ch)) {
				open.push(closers.get(ch));
			} else if (ch === open[open.length - 1]) {
				open.pop();
			} else if (
				open.length === 0 &&
				(ch === comma || (ch === colon && previous !== closeParen))
			) {
				// `@return string, number` and `@class Dog: Animal`
				return offset;
			}
			offset++;
		}
		previous = ch;
	}
}

/** Returns the length of a parameter or field name, with its optional `?`. */
function scanDocName(input) {
	if (input.next === dot && input.peek(1) === dot && input.peek(2) === dot) {
		return 3;
	}
	if (!isNameStart(input.next)) return 0;
	let length = 1;
	while (isNameChar(input.peek(length))) length++;
	return input.peek(length) === question ? length + 1 : length;
}

/** Splits the text after the dashes of a `---` comment. */
export const annotationTokens = new ExternalTokenizer((input, stack) => {
	if (isLineEnd(input.next)) return;
	if (isBlank(input.next) && stack.canShift(blank)) {
		input.acceptToken(blank, skipBlanks(input, 0));
		return;
	}
	if (input.next === at && stack.canShift(otherTag)) {
		let name = "";
		let length = 1;
		while (isNameChar(input.peek(length))) {
			name += String.fromCharCode(input.peek(length++));
		}
		if (name) {
			const tag = paramTags.has(name)
				? paramTag
				: typeTags.has(name)
					? typeTag
					: otherTag;
			input.acceptToken(tag, length);
			return;
		}
	}
	if (stack.canShift(DocName)) {
		const length = scanDocName(input);
		if (length > 0) {
			input.acceptToken(DocName, length);
			return;
		}
	}
	if (stack.canShift(DocType)) {
		const length = scanType(input);
		if (length > 0) {
			input.acceptToken(DocType, length);
			return;
		}
	}
	while (!isLineEnd(input.next)) input.advance();
	input.acceptToken(DocText);
});
