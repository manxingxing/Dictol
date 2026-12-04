# Dictol Accessibility

Standalone Node.js native addon for reading text at a physical screen point.

The package exports the same API on macOS and Windows:

- `readAccessibleText(x, y, includeContext = false)` returns a word and its screen bounds,
  or a failure reason. With `includeContext: true`, the result also contains text
  and a UTF-16 offset into that text.
- `readAccessibleSelection(points?)` returns the focused application's continuous selection
  as `{ text, start, end, programName }` inside `result`, or a failure reason.
  The surrounding window includes up to 4096 characters on each side. Offsets are
  UTF-16, and `programName` matches selection-hook's bundle identifier on macOS
  or executable filename on Windows. Unsupported or empty selections have no result.
  macOS also reads web document text marker selections. When it can locate the
  selection in adjacent inline text nodes, it expands context using the same
  rules as hover lookup. Otherwise it reads up to the paragraphs containing
  the selected text. Numeric ranges provide context when they belong to a text
  node or text control. Windows checks ancestor text providers when the focused
  provider has no selected text.
  On macOS, up to three optional captured screen points (`{ x, y }`) also support read-only providers
  that expose selected text without a range (such as PDFKit). The hit node must
  belong to the selected application's process, and the selected text must match
  a unique range whose geometry contains a point. The original mouse endpoints
  take precedence over the selection rectangle, whose center can lie between lines.
  Existing range-based reads take precedence. Windows callers omit the points.
- AI lookups pass `includeContext: true`: macOS can join adjacent inline
  Accessibility text nodes, while Windows returns the containing UI Automation
  paragraph for shared sentence extraction in the main process.
- macOS uses the Objective-C Accessibility bridge and a direct Node-API addon.
- Windows uses the existing Rust UI Automation implementation with napi-rs.

`index.js` loads the binary for `process.platform` and `process.arch`. The
application adapts the result to the shared hover-text interface in its main
process.

Build on macOS or Windows with `npm run build` from this directory. Build output
is written to `prebuilds/<platform>-<arch>/accessibility.node`. The root
`npm run native:build` command builds MDict and Accessibility for the requested
target; Windows cross-compilation remains orchestrated by
`scripts/build-native.mjs`.

On macOS, run the Accessibility fallback regression test with:

```sh
clang -fobjc-arc -fblocks tests/native/accessibility/macos/ax-fallback.m \
  -framework ApplicationServices -framework Foundation -framework AppKit -framework NaturalLanguage \
  -o /tmp/dictol-ax-fallback-test && /tmp/dictol-ax-fallback-test
```

The same command with `tests/native/accessibility/macos/selection-context.m`
checks bounded selection context and UTF-16 offsets.
