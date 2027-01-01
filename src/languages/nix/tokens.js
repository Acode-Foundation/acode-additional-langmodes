import { ExternalTokenizer } from "@lezer/lr";
import {
	builtinConstants,
	builtinFunctions,
	globalFunctions,
} from "./keywords.js";
import {
	BlockComment,
	builtin,
	DocComment,
	pathContent,
	pathEnd,
	pathInterpolationStart,
	pathStart,
} from "./parser.terms.js";

const eof = -1;
const dollar = 36;
const star = 42;
const plus = 43;
const dash = 45;
const dot = 46;
const slash = 47;
const underscore = 95;
const openBrace = 123;
const tilde = 126;

// -- Built-in names ---------------------------------------------------------

// Everything in `builtins` is also in scope with a `__` prefix.
const builtinNames = new Set([
	"builtins",
	...globalFunctions,
	...[...builtinConstants, ...builtinFunctions].map((name) => `__${name}`),
]);

export function specializeBuiltin(name) {
	return builtinNames.has(name) ? builtin : -1;
}

// -- Comments ---------------------------------------------------------------

/** `/* ... *\/` and the doc comments of RFC 145, which start with `/**`. */
export const comments = new ExternalTokenizer((input) => {
	if (input.next !== slash || input.peek(1) !== star) return;
	const third = input.peek(2);
	const isDoc =
		third === star && input.peek(3) !== star && input.peek(3) !== slash;
	input.advance(2);
	while (input.next !== eof) {
		if (input.next === star && input.peek(1) === slash) {
			input.advance(2);
			break;
		}
		input.advance();
	}
	input.acceptToken(isDoc ? DocComment : BlockComment);
});

// -- Paths ------------------------------------------------------------------

function isPathChar(ch) {
	return (
		(ch >= 97 && ch <= 122) ||
		(ch >= 65 && ch <= 90) ||
		(ch >= 48 && ch <= 57) ||
		ch === dot ||
		ch === dash ||
		ch === plus ||
		ch === underscore
	);
}

const startsInterpolation = (input, offset) =>
	input.peek(offset) === dollar && input.peek(offset + 1) === openBrace;

/**
 * Moves `offset` past `a/b/c`. Slashes only belong to a path when something
 * follows them, which leaves the `//` operator alone.
 */
function scanPath(input, offset) {
	for (;;) {
		const ch = input.peek(offset);
		if (isPathChar(ch)) {
			offset++;
		} else if (
			ch === slash &&
			(isPathChar(input.peek(offset + 1)) ||
				startsInterpolation(input, offset + 1))
		) {
			offset++;
		} else {
			return offset;
		}
	}
}

/**
 * The start of a path, up to its first interpolation. What makes `a/b` a path
 * rather than a name is the slash, which can be any distance away.
 */
export const pathStarts = new ExternalTokenizer((input) => {
	const home = input.next === tilde;
	if (!home && input.next !== slash && !isPathChar(input.next)) return;
	if (home && input.peek(1) !== slash) return;

	let offset = home ? 1 : 0;
	while (isPathChar(input.peek(offset))) offset++;
	if (input.peek(offset) !== slash) return;

	const end = scanPath(input, offset);
	if (end > offset) {
		input.acceptToken(pathStart, end);
	} else if (home || isRelativePrefix(input, offset)) {
		// `./` on its own is not valid, but it is how every path starts out.
		if (input.peek(offset + 1) !== slash) {
			input.acceptToken(pathStart, offset + 1);
		}
	}
});

/** Whether the first `length` characters are `.` or `..`. */
function isRelativePrefix(input, length) {
	return (
		(length === 1 || length === 2) &&
		input.next === dot &&
		input.peek(length - 1) === dot
	);
}

export const pathParts = new ExternalTokenizer((input) => {
	if (startsInterpolation(input, 0)) {
		input.acceptToken(pathInterpolationStart, 2);
		return;
	}
	const end = scanPath(input, 0);
	if (end > 0) input.acceptToken(pathContent, end);
	else input.acceptToken(pathEnd);
});
