# Additional Language Modes for Acode

Adds CodeMirror language support for languages that are not bundled with Acode.

## Included modes

- AutoHotkey (`.ahk`, `.ah1`, `.ah2`, `.ahk1`, `.ahk2`)
- AsciiDoc (`.adoc`, `.asciidoc`, `.asc`)
- Assembly (`.asm`, `.s`, `.S`, `.nasm`)
- Zig (`.zig`, `.zon`)
- Git ignore (`.gitignore`, `.ignore`, Git exclude-style files)
- Git attributes (`.gitattributes`, Git attributes-style files)
- Git Commit Message (`^COMMIT_EDITMSG`, `^commit_editmsg`)
- JSONC (`.jsonc`)
- JSON Lines (`.jsonl`, `.ndjson`, `.jsonlines`, `.ldjson`, `.ldj`)
- YAML Enhanced (`.yaml`, `.yml`), with structural parsing and core-schema scalar highlighting
- BibTeX (`.bib`)
- Elixir (`.ex`, `.exs`, `.eex`, `.heex`, `.leex`)
- EJS (`.ejs`)
- GolfScript (`.gs`)
- GraphQL (`.graphql`, `.graphqls`, `.gql`)
- Graphviz DOT (`.dot`, `.gv`)
- HCL / Terraform (`.hcl`, `.tf`, `.tfvars`)
- J (`.ijs`)
- Janet (`.janet`)
- Pkl (`.pkl`)
- Svelte (`.svelte`)
- WGSL (`.wgsl`)
- Gleam (`.gleam`)
- Makefile (`.mk`, `.mak`, `.make`, `Makefile`, `makefile`, `GNUmakefile`)
- Solidity (`.sol`)
- Ada (`.ada`, `.adb`, `.ads`)
- Handlebars (`.hbs`, `.handlebars`)
- Mustache (`.mustache`)
- Nim (`.nim`, `.nims`, `.nimble`), with a full Lezer parser, highlighting,
  indentation, folding, and context-aware completion
- Nix (`.nix`), with a full Lezer parser, highlighting, indentation, folding,
  and completion of builtins and common `lib` functions
- Lezer grammar (`.grammar`), with a full Lezer parser, highlighting, folding,
  indentation, and context-aware completion of directives, props, and rule names

### Enhanced replacements for legacy modes

Current Acode highlights these languages with `@codemirror/legacy-modes`
stream tokenizers (C uses the C++ grammar). The plugin provides Lezer-based
parsers (community packages, plus first-party Erlang and Lua grammars) and makes them
the default for matching files.

While Acode still ships its own mode, the plugin registers as
`<name>-enhanced` ("Kotlin (Enhanced)") so both stay in the mode picker. Once
Acode drops it, the plugin registers under the canonical name (`kotlin`,
"Kotlin").

- C (`.c`, `.h`, `.ino`)
- Clojure (`.clj`, `.cljs`, `.cljc`, `.cljx`, `.edn`)
- Erlang (`.erl`, `.hrl`, `.escript`, `.app.src`)
- Kotlin (`.kt`, `.kts`)
- LaTeX (`.tex`, `.ltx`, `.sty`, `.cls`, `.latex`)
- Lua (`.lua`), covering Lua 5.1 to 5.5, LuaJIT, and LuaLS annotations
- Swift (`.swift`)

Community modes are registered only when Acode does not already provide a mode
with the same name. Replacement modes list at least the same extensions as
Acode's mode, so Acode's modelist tie-break (later registration wins) selects
them while both exist. Languages already covered by Acode's
`@codemirror/language-data` registry are intentionally not duplicated.

## Adding another language

1. Create `src/languages/<language>/index.js`.
2. Export a descriptor containing `name`, `caption`, `extensions`, and a lazy
   `load()` function that returns a CodeMirror extension or `LanguageSupport`.
3. Add the descriptor to `src/languages/index.js`.

The language can use `StreamLanguage`, `LRLanguage` with a Lezer parser, or an
existing CodeMirror language package. Registration and cleanup are handled by
the shared registry.

## Build

```sh
bun install
bun run check
bun run build
```
