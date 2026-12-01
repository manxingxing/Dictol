import AppKit
import Foundation
import NaturalLanguage
import SwiftUI
import Translation

private struct TranslationInput: Decodable {
    let text: String
    let sourceLanguage: String
    let targetLanguage: String
}

private struct TranslationOutput: Encodable {
    let text: String?
    let detectedSourceLanguage: String?
    let error: String?
}

private struct TranslationView: View {
    let input: TranslationInput
    let finish: (TranslationOutput) -> Void

    private var source: Locale.Language? {
        let identifier = input.sourceLanguage == "auto"
            ? detectSourceLanguage(input.text, excluding: input.targetLanguage)
            : input.sourceLanguage
        return identifier.map(Locale.Language.init(identifier:))
    }

    var body: some View {
        Text(" ")
            .translationTask(
                source: source,
                target: Locale.Language(identifier: input.targetLanguage)
            ) { session in
                do {
                    let response = try await session.translate(input.text)
                    finish(.init(
                        text: response.targetText,
                        detectedSourceLanguage: response.sourceLanguage.languageCode?.identifier,
                        error: nil
                    ))
                } catch {
                    finish(.init(
                        text: nil,
                        detectedSourceLanguage: nil,
                        error: error.localizedDescription
                    ))
                }
            }
    }
}

private let supportedLanguages: [NLLanguage: String] = [
    .simplifiedChinese: "zh",
    .traditionalChinese: "zh",
    .english: "en",
    .japanese: "ja",
    .korean: "ko",
    .french: "fr",
    .german: "de",
]

/// 将自动检测限定在应用支持的语言内，减少短文本因概率被无关语言稀释而回退 nil 的情况；
/// 把握不足或命中目标语言时仍返回 nil，交由系统翻译自行判断。
private func detectSourceLanguage(_ text: String, excluding targetLanguage: String) -> String? {
    let recognizer = NLLanguageRecognizer()
    recognizer.languageConstraints = Array(supportedLanguages.keys)
    recognizer.processString(text)
    var scores: [String: Double] = [:]
    for (language, probability) in recognizer.languageHypotheses(withMaximum: supportedLanguages.count) {
        if let identifier = supportedLanguages[language] {
            scores[identifier, default: 0] += probability
        }
    }
    guard let best = scores.max(by: { $0.value < $1.value }),
          best.value >= 0.4,
          best.key != targetLanguage else { return nil }
    return best.key
}

@MainActor
private final class TranslationApplication: NSObject, NSApplicationDelegate {
    private let input: TranslationInput
    private var window: NSWindow?
    private var finished = false

    init(input: TranslationInput) {
        self.input = input
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let window = NSWindow(
            contentRect: NSRect(x: -2000, y: -2000, width: 100, height: 100),
            styleMask: [.borderless],
            backing: .buffered,
            defer: false
        )
        window.contentView = NSHostingView(rootView: TranslationView(input: input, finish: finish))
        window.alphaValue = 0
        window.orderFront(nil)
        self.window = window
    }

    private func finish(_ result: TranslationOutput) {
        guard !finished else { return }
        finished = true
        write(result)
        NSApplication.shared.terminate(nil)
    }
}

private func write(_ result: TranslationOutput) {
    guard let data = try? JSONEncoder().encode(result) else { return }
    FileHandle.standardOutput.write(data)
}

@main
private struct Program {
    @MainActor
    static func main() {
        do {
            let data = FileHandle.standardInput.readDataToEndOfFile()
            let input = try JSONDecoder().decode(TranslationInput.self, from: data)
            let app = NSApplication.shared
            app.setActivationPolicy(.accessory)
            let delegate = TranslationApplication(input: input)
            app.delegate = delegate
            app.run()
        } catch {
            write(.init(text: nil, detectedSourceLanguage: nil, error: "系统翻译请求无效。"))
        }
    }
}
