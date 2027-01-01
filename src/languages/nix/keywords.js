function words(value) {
	return value.trim().split(/\s+/);
}

// `or` is a keyword only after a selection (`a.b or c`).
export const keywords = words(`
	assert else if in inherit let or rec then with
`);

export const constants = words("false null true");

/** Names that are in scope everywhere, without the `builtins.` prefix. */
export const globalFunctions = words(`
	abort baseNameOf break derivation derivationStrict dirOf fetchGit
	fetchMercurial fetchTarball fetchTree fromTOML import isNull map
	placeholder removeAttrs scopedImport throw toString
`);

export const builtinFunctions = words(`
	abort add addDrvOutputDependencies addErrorContext all any appendContext
	attrNames attrValues baseNameOf bitAnd bitOr bitXor break catAttrs ceil
	compareVersions concatLists concatMap concatStringsSep convertHash deepSeq
	derivation dirOf div elem elemAt fetchClosure fetchGit fetchMercurial
	fetchTarball fetchTree fetchurl filter filterSource findFile
	flakeRefToString floor foldl' fromJSON fromTOML functionArgs genList
	genericClosure getAttr getContext getEnv getFlake groupBy hasAttr
	hasContext hashFile hashString head import intersectAttrs isAttrs isBool
	isFloat isFunction isInt isList isNull isPath isString length lessThan
	listToAttrs map mapAttrs match mul outputOf parseDrvName parseFlakeRef
	partition path pathExists placeholder readDir readFile readFileType
	removeAttrs replaceStrings scopedImport seq sort split splitVersion
	storePath stringLength sub substring tail throw toFile toJSON toPath
	toString toXML trace traceVerbose tryEval typeOf
	unsafeDiscardOutputDependency unsafeDiscardStringContext
	unsafeGetAttrPos warn zipAttrsWith
`);

export const builtinConstants = words(`
	currentSystem currentTime false langVersion nixPath nixVersion null
	storeDir true
`);

/** The parts of Nixpkgs' `lib` that packages and modules use the most. */
export const libFunctions = words(`
	assertMsg attrByPath attrNames attrValues callPackageWith cleanSource
	composeExtensions concatLines concatMap concatMapAttrs concatMapStrings
	concatMapStringsSep concatStrings concatStringsSep const elem escapeShellArg
	escapeShellArgs extendMkDerivation fakeHash filter filterAttrs findFirst
	fix flatten flip foldl' foldr forEach genAttrs getAttrFromPath getBin
	getDev getExe getExe' getLib groupBy hasAttrByPath hasInfix hasPrefix
	hasSuffix head id importJSON importTOML intersectLists isDerivation
	isString last length listToAttrs literalExpression
	literalMD makeBinPath makeExtensible makeLibraryPath makeOverridable
	makeSearchPath mapAttrs mapAttrs' mapAttrsToList mapNullable mergeAttrs
	mkAfter mkAliasOptionModule mkBefore mkDefault mkEnableOption mkForce mkIf
	mkMerge mkOption mkOrder mkOverride mkPackageOption mkRemovedOptionModule
	mkRenamedOptionModule nameValuePair nixosSystem optional optionalAttrs
	optionalString optionals partition pipe range recursiveUpdate
	removePrefix removeSuffix replaceStrings splitString subtractLists
	throwIf throwIfNot toInt toList toLower toUpper trace unique updateManyAttrsByPath
	versionAtLeast versionOlder warn warnIf zipAttrsWith zipListsWith
`);

export const libNamespaces = words(`
	asserts attrsets cli customisation debug fileset filesystem generators
	gvariant licenses lists maintainers meta modules options path platforms
	sourceTypes strings systems teams trivial types versions
`);

/** Members of `lib.types`, which option declarations name constantly. */
export const libTypes = words(`
	addCheck anything attrs attrsOf attrTag bool coercedTo commas deferredModule
	either enum envVar float functionTo int ints lazyAttrsOf lines listOf
	luaInline nonEmptyListOf nonEmptyStr nullOr number numbers oneOf
	optionType package passwdEntry path pathInStore pkgs port raw separatedString
	shellPackage singleLineStr str strMatching submodule submoduleWith
	uniq unique unspecified
`);
