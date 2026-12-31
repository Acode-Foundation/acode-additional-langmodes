function words(value) {
	return value.trim().split(/\s+/);
}

// Reserved in every Lua version. `goto` (5.2) and `global` (5.5) are keywords
// only where the grammar expects them, so they are not listed here.
export const keywords = words(`
	and break do else elseif end false for function if in local nil not or
	repeat return then true until while
`);

export const contextualKeywords = words("global goto");

/** Global functions of Lua 5.1 - 5.5. */
export const globalFunctions = words(`
	assert collectgarbage dofile error getfenv getmetatable ipairs load
	loadfile loadstring module next pairs pcall print rawequal rawget rawlen
	rawset require select setfenv setmetatable tonumber tostring type unpack
	warn xpcall
`);

export const globalVariables = words("_ENV _G _VERSION");

/** Functions of the standard libraries, and of LuaJIT's `bit` and `jit`. */
export const libraryFunctions = {
	bit: words(`
		arshift band bnot bor bswap bxor lshift rol ror rshift tobit tohex
	`),
	coroutine: words(`
		close create isyieldable resume running status wrap yield
	`),
	debug: words(`
		debug getfenv gethook getinfo getlocal getmetatable getregistry
		getupvalue getuservalue setfenv sethook setlocal setmetatable
		setupvalue setuservalue traceback upvalueid upvaluejoin
	`),
	io: words(`
		close flush input lines open output popen read tmpfile type write
	`),
	jit: words("flush off on status"),
	math: words(`
		abs acos asin atan atan2 ceil cos cosh deg exp floor fmod frexp ldexp
		log log10 max min modf pow rad random randomseed sin sinh sqrt tan tanh
		tointeger type ult
	`),
	os: words(`
		clock date difftime execute exit getenv remove rename setlocale time
		tmpname
	`),
	package: words("loadlib searchpath seeall"),
	string: words(`
		byte char dump find format gmatch gsub len lower match pack packsize
		rep reverse sub unpack upper
	`),
	table: words("concat create insert maxn move pack remove sort unpack"),
	utf8: words("char codepoint codes len offset"),
};

export const libraryConstants = {
	io: words("stderr stdin stdout"),
	jit: words("arch os version version_num"),
	math: words("huge maxinteger mininteger pi"),
	package: words("config cpath loaded loaders path preload searchers"),
	utf8: words("charpattern"),
};

/** String functions that are usable as methods: `s:upper()`. */
export const stringMethods = libraryFunctions.string.filter(
	(name) => name !== "char" && name !== "dump",
);
