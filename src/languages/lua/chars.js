// Character codes and classes shared by the Lua tokenizers.

export const eof = -1;
export const tab = 9;
export const newline = 10;
export const carriageReturn = 13;
export const space = 32;
export const doubleQuote = 34;
export const hash = 35;
export const singleQuote = 39;
export const openParen = 40;
export const closeParen = 41;
export const comma = 44;
export const dash = 45;
export const dot = 46;
export const colon = 58;
export const lessThan = 60;
export const equals = 61;
export const greaterThan = 62;
export const question = 63;
export const at = 64;
export const openBracket = 91;
export const backslash = 92;
export const closeBracket = 93;
export const backtick = 96;
export const openBrace = 123;
export const pipe = 124;
export const closeBrace = 125;

export function isBlank(ch) {
	return ch === space || ch === tab;
}

export function isLineEnd(ch) {
	return ch === newline || ch === carriageReturn || ch === eof;
}

export function isWhitespace(ch) {
	return (ch >= tab && ch <= carriageReturn) || ch === space;
}

export function isDigit(ch) {
	return ch >= 48 && ch <= 57;
}

/** Same characters as `identifierStart` in the grammar. */
export function isNameStart(ch) {
	return (
		(ch >= 97 && ch <= 122) ||
		(ch >= 65 && ch <= 90) ||
		ch === 95 ||
		(ch >= 0xa1 && ch !== 0xfeff)
	);
}

export function isNameChar(ch) {
	return isNameStart(ch) || isDigit(ch);
}
