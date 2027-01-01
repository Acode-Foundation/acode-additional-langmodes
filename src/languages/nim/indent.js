import { delimitedIndent, syntaxTree } from "@codemirror/language";

// Statements, and the parts of them that take lines of their own. What is on
// such a line is indented relative to it.
const lineNodes = new Set([
	"AsmStatement",
	"BindStatement",
	"ConditionalField",
	"DeferStatement",
	"DoBlock",
	"ElseBranch",
	"EnumMember",
	"ExceptBranch",
	"ExpressionStatement",
	"Field",
	"FieldBranch",
	"FinallyBranch",
	"ImportStatement",
	"OfBranch",
	"RoutineDeclaration",
	"TypeDeclaration",
	"TypeDefinition",
	"Variable",
	"VariableDeclaration",
	"VariantField",
	"WhileStatement",
]);

const commentNodes = new Set([
	"BlockComment",
	"DocBlockComment",
	"DocComment",
	"LineComment",
]);

// The nodes that each branch keyword can continue.
const branchOwners = {
	of: ["CaseExpression", "VariantField"],
	elif: ["IfExpression", "CaseExpression", "ConditionalField", "VariantField"],
	else: ["IfExpression", "CaseExpression", "ConditionalField", "VariantField"],
	except: ["TryExpression"],
	finally: ["TryExpression"],
};

const openingKeyword =
	/(?:^|\W)(?:const|let|type|using|var|enum|object|tuple|concept|import|include|export)$/;
const wordOperator =
	/(?:^|\W)(?:and|or|xor|not|in|notin|is|isnot|div|mod|shl|shr)$/;

const isBranch = (node) => node.name.endsWith("Branch");

function startsLine(state, pos) {
	const line = state.doc.lineAt(pos);
	return !line.text.slice(0, pos - line.from).trim();
}

/** The innermost line node around `node` that is the first thing on its line. */
function enclosingLine(state, node) {
	for (let cur = node; cur; cur = cur.parent) {
		if (lineNodes.has(cur.name) && startsLine(state, cur.from)) return cur;
	}
	return null;
}

/**
 * The code before `pos` on the last line that has any: its text without a
 * comment, the node that it ends with, and whether it is only a comment.
 */
function codeBefore(state, pos) {
	let line = state.doc.lineAt(pos);
	let text = line.text.slice(0, pos - line.from);
	while (!text.trim()) {
		if (line.number === 1) return null;
		line = state.doc.line(line.number - 1);
		text = line.text;
	}
	text = text.trimEnd();
	const tree = syntaxTree(state);
	let node = tree.resolveInner(line.from + text.length, -1);
	if (commentNodes.has(node.name)) {
		const code = text.slice(0, Math.max(0, node.from - line.from)).trimEnd();
		if (!code) return { line, text, node, isComment: true };
		text = code;
		node = tree.resolveInner(line.from + text.length, -1);
	}
	return { line, text, node, isComment: false };
}

/** Whether `before` ends with something that is continued one unit in. */
function opensBlock({ line, text, node }) {
	if (/[:=]$/.test(text) && node.name !== "Operator") return true;
	if (openingKeyword.test(text)) return true;
	const end = line.from + text.length;
	for (let cur = node; cur && cur.to === end; cur = cur.parent) {
		if (cur.name === "ObjectType") return !cur.getChild("Block");
	}
	return false;
}

function continues({ text, node }) {
	if (node.name === "Operator" || wordOperator.test(text)) return true;
	if (!text.endsWith(",")) return false;
	for (let cur = node; cur && cur.name !== "Block"; cur = cur.parent) {
		if (cur.name === "EnumType") return false;
	}
	return true;
}

/** The column of the branches of `owner`, such as the `of` in a `case`. */
function branchColumn(context, owner) {
	let last = owner.lastChild;
	while (last && !(isBranch(last) && startsLine(context.state, last.from))) {
		last = last.prevSibling;
	}
	return context.column((last ?? owner).from);
}

/**
 * The indentation of a line that starts with a branch keyword. It lines up with
 * the innermost statement that it can belong to, unless it was already moved to
 * an outer one.
 */
function branchIndent(context, word, before) {
	const owners = branchOwners[word];
	const current =
		context.simulatedBreak == null ? context.lineIndent(context.pos) : -1;
	let innermost = null;
	for (let cur = before.node; cur; cur = cur.parent) {
		if (!owners.includes(cur.name)) continue;
		const column = branchColumn(context, cur);
		if (column === current) return column;
		const last = cur.lastChild;
		const isComplete =
			last?.name === "ElseBranch" &&
			last.firstChild?.name === "else" &&
			last.from < context.pos;
		if (!isComplete) innermost ??= column;
	}
	return innermost;
}

/** The indentation of an existing line, as far as its statement is known. */
function knownIndent(context) {
	const { state, pos, unit } = context;
	const line = state.doc.lineAt(pos);
	const from = line.from + /^\s*/.exec(line.text)[0].length;
	let node = syntaxTree(state).resolveInner(from, 1);
	while (node && !(lineNodes.has(node.name) && node.from === from)) {
		if (node.from < from) return null;
		node = node.parent;
	}
	while (node?.parent?.from === from && lineNodes.has(node.parent.name)) {
		node = node.parent;
	}
	if (!node || isBranch(node)) return null;
	if (node.parent?.name === "Program") return 0;
	if (node.parent?.name !== "Block") return null;
	for (let prev = node.prevSibling; prev; prev = prev.prevSibling) {
		if (lineNodes.has(prev.name)) return context.lineIndent(prev.from);
	}
	const header = enclosingLine(state, node.parent.parent);
	return header ? context.lineIndent(header.from) + unit : null;
}

/**
 * Nim's blocks have no end, so a new line stays in the block that the line
 * before it is in, or opens.
 */
export function lineIndent(context) {
	const { state, pos, textAfter, unit } = context;
	const before = codeBefore(state, pos);
	if (!before) return 0;

	const word = /^\s*(of|elif|else|except|finally)\b/.exec(textAfter)?.[1];
	if (word) {
		const indent = branchIndent(context, word, before);
		if (indent != null) return indent;
	} else if (textAfter.trim() && context.simulatedBreak == null) {
		const indent = knownIndent(context);
		if (indent != null) return indent;
	}

	if (before.isComment) return context.lineIndent(before.line.from);
	const node = enclosingLine(state, before.node);
	const base = node
		? context.lineIndent(node.from)
		: context.lineIndent(before.line.from);
	return opensBlock(before) || continues(before) ? base + unit : base;
}

/** Brackets, and the blocks of the anonymous procs in them. */
export function bracketIndent(closing) {
	const delimited = delimitedIndent({ closing, align: false });
	return (context) => {
		const before = codeBefore(context.state, context.pos);
		if (!before || context.textAfter.trim().startsWith(closing)) {
			return delimited(context);
		}
		for (let cur = before.node; cur; cur = cur.parent) {
			if (cur.from <= context.node.from) break;
			const isLine =
				lineNodes.has(cur.name) && startsLine(context.state, cur.from);
			if (isLine || (cur.name === "Body" && opensBlock(before))) {
				return lineIndent(context);
			}
		}
		return delimited(context);
	};
}
