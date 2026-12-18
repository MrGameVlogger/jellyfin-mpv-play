import Foundation

// Behavioral check for the macOS config parser (tests/config-parsers.test.mjs).
// Modes: extract (default) prints the value of key "v"; strip prints
// stripComments of stdin; escape prints escapeConfigValue of stdin; decrypt
// prints decryptValue of stdin (or "<nil>").
let data = FileHandle.standardInput.readDataToEndOfFile()
let text = String(data: data, encoding: .utf8) ?? ""
if CommandLine.arguments.contains("split") {
    print(ConfigParser.splitConfigArray(text).joined(separator: "\n"), terminator: "")
} else if CommandLine.arguments.contains("decrypt") {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    print(ConfigParser.decryptValue(trimmed) ?? "<nil>", terminator: "")
} else if CommandLine.arguments.contains("strip") {
    print(ConfigParser.stripComments(from: text), terminator: "")
} else if CommandLine.arguments.contains("escape") {
    print(ConfigParser.escapeConfigValue(text), terminator: "")
} else {
    print(ConfigParser.extractValue(from: text, key: "v"), terminator: "")
}
