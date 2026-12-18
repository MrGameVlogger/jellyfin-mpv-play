import Foundation

// Behavioral check for the macOS config parser (tests/config-parsers.test.mjs).
// Modes: extract (default) prints the value of key "v"; strip prints
// stripComments of stdin; escape prints escapeConfigValue of stdin; decrypt
// prints decryptValue of stdin (or "<nil>").
let data = FileHandle.standardInput.readDataToEndOfFile()
let text = String(data: data, encoding: .utf8) ?? ""
// Bytes, never text-mode print: on Windows the text layer can translate LF
// to CRLF and the joined items compared one byte off (mirror of the Python
// runner's stdout fix).
func emit(_ s: String) {
    try? FileHandle.standardOutput.write(contentsOf: Array(s.utf8))
}
if CommandLine.arguments.contains("split") {
    emit(ConfigParser.splitConfigArray(text).joined(separator: "\n"))
} else if CommandLine.arguments.contains("decrypt") {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    emit(ConfigParser.decryptValue(trimmed) ?? "<nil>")
} else if CommandLine.arguments.contains("strip") {
    emit(ConfigParser.stripComments(from: text))
} else if CommandLine.arguments.contains("escape") {
    emit(ConfigParser.escapeConfigValue(text))
} else {
    emit(ConfigParser.extractValue(from: text, key: "v"))
}
