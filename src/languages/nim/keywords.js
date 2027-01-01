function words(value) {
	return value.trim().split(/\s+/);
}

export const keywords = words(`
	addr and as asm bind block break case cast concept const continue converter
	defer discard distinct div do elif else enum except export finally for from
	func if import in include is isnot iterator let macro method mixin mod nil
	not notin object of or out proc ptr raise ref return shl shr static template
	try tuple type using var when while xor yield
`);

export const booleans = words("false true");

export const builtinTypes = words(`
	any array auto bool byte cchar cdouble cfloat char cint clong clonglong
	cshort csize_t cstring cstringArray cuchar cuint culong culonglong cushort
	float float32 float64 int int16 int32 int64 int8 lent iterable openArray
	owned pointer range seq set sink string typed typedesc uint uint16 uint32
	uint64 uint8 untyped varargs void
`);

/** Functions of `system`, which every module imports. */
export const builtinFunctions = words(`
	abs add addFloat addInt alloc alloc0 allocShared assert astToStr card chr
	clamp close cmp compileOption contains copyMem countdown countup
	create createShared dealloc debugEcho declared declaredInScope deepCopy
	default defined del delete doAssert doAssertRaises echo equalMem excl fail
	failedAssertImpl fieldPairs fields find getCurrentException
	getCurrentExceptionMsg getTypeInfo gorge gorgeEx high inc dec incl insert
	instantiationInfo isMainModule isNil items iterations len low max min
	move mitems moveMem mpairs new newException newSeq newSeqOfCap newSeqUninit
	newString newStringOfCap ord pairs parallel pop pred quit raiseAssert
	rangeCheck readFile readLine repr reset runnableExamples setCurrentException
	setLen shallowCopy sizeof slurp spawn stackTraceAvailable staticExec
	staticRead stdin stdout stderr substr succ swap toFloat toInt toOpenArray
	typeof unsafeAddr unsafeNew varargsLen wasMoved write writeFile writeLine
	zeroMem
`);

// The ones that are highlighted wherever they occur. The others, such as `add`
// and `len`, are common names for variables, parameters and fields too.
export const specialFunctions = words(`
	assert astToStr compiles debugEcho declared declaredInScope defined
	doAssert doAssertRaises echo getCurrentException getCurrentExceptionMsg
	gorge high instantiationInfo isNil low newException newSeq newSeqOfCap
	newString newStringOfCap ord quit raiseAssert repr runnableExamples sizeof
	staticExec staticRead succ typeof unsafeAddr wasMoved
`);

/** What is usually called on strings, sequences and tables. */
export const commonMethods = words(`
	add addr allIt anyIt capitalizeAscii clear contains count deduplicate del
	delete endsWith excl filter filterIt find foldl get getOrDefault hasKey high
	incl indent insert isEmptyOrWhitespace isNil items join keep keys len low
	map mapIt mgetOrPut mitems mpairs pairs parseFloat parseInt pop repeat
	replace reverse reversed setLen sort sorted sortedByIt split splitLines
	splitWhitespace startsWith strip toFloat toHex toHashSet toInt toLowerAscii
	toOpenArray toSeq toTable toUpperAscii unindent values zip
`);

export const pragmas = words(`
	acyclic align async base benign bitsize borrow bycopy byref cast cdecl
	codegenDecl compile compileTime computedGoto constructor cursor deprecated
	dirty discardable dynlib emit error experimental explain exportc exportcpp
	final forbids gcsafe global guard header hint importc importcpp importjs
	importobjc incompleteStruct inheritable inject inline intdefine link locks
	magic noconv nodecl noInit noinline noreturn noSideEffect nimcall
	overloadable packed passc passl pop pragma pure push raises register
	requiresInit sideEffect size stackTrace stdcall strdefine tags thread
	threadvar union unroll used varargs volatile warning
`);

export const modules = words(`
	algorithm asyncdispatch asyncfutures asyncnet base64 bitops browsers cgi
	complex cookies cpuinfo critbits deques dirs distros dom editdistance
	encodings endians enumerate files hashes heapqueue htmlgen htmlparser
	httpclient httpcore importutils intsets json jsonutils lenientops lexbase
	lists locks logging macros marshal math md5 memfiles mimetypes monotimes
	nativesockets net nre options oids os osproc parsecfg parsecsv parseopt
	parsesql parseutils parsexml paths pegs private random rationals re
	ropes sequtils sets setutils sha1 strbasics streams strformat strscans
	strtabs strutils sugar symlinks syncio sysrand tables tempfiles terminal
	threadpool times typeinfo typetraits unicode unidecode unittest uri
	volatile with wordwrap wrapnils xmlparser xmltree
`);
