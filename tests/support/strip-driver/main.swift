import Foundation

// Behavioral check for the macOS config parser: reads config text on stdin,
// prints the value of key "v" (tests/config-parsers.test.mjs).
let data = FileHandle.standardInput.readDataToEndOfFile()
let text = String(data: data, encoding: .utf8) ?? ""
print(ConfigParser.extractValue(from: text, key: "v"), terminator: "")
