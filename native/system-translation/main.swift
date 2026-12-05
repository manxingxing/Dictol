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
    var errorCode: String? = nil
}

private let languagePackUnavailable = TranslationOutput(
    text: nil,
    detectedSourceLanguage: nil,
    error: "系统翻译的语言包尚未就绪，请在「设置 → 翻译 → 管理语言」中检查。",
    errorCode: "language-pack-unavailable"
)

private let unsupportedLanguagePair = TranslationOutput(
    text: nil,
    detectedSourceLanguage: nil,
    error: "系统翻译不支持当前语言对。"
)

private struct TranslationView: View {
    let text: String
    let source: Locale.Language
    let target: Locale.Language
    let finish: (TranslationOutput) -> Void

    var body: some View {
        Text(" ")
            .translationTask(source: source, target: target) { session in
                do {
                    let response = try await session.translate(text)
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

private func detectFallbackSourceLanguage(_ text: String, excluding targetLanguage: String) -> String? {
    let recognizer = NLLanguageRecognizer()
    recognizer.processString(text)
    let hypotheses = recognizer.languageHypotheses(withMaximum: 2)
        .sorted { $0.value > $1.value }
    guard let best = hypotheses.first else { return nil }
    let second = hypotheses.dropFirst().first?.value ?? 0
    guard best.value >= 0.80, (best.value - second) >= 0.20 else { return nil }
    let code = best.key.rawValue.lowercased().split(separator: "-").first.map(String.init)
    guard let code, !code.isEmpty, code != targetLanguage else { return nil }
    return code
}

@MainActor
private final class TranslationApplication: NSObject, NSApplicationDelegate {
    private let text: String
    private let source: Locale.Language
    private let target: Locale.Language
    private var window: NSWindow?
    private var finished = false

    init(text: String, source: Locale.Language, target: Locale.Language) {
        self.text = text
        self.source = source
        self.target = target
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        Task { @MainActor in
            // On macOS 15, SwiftUI sessions can prompt for downloads. Confirm readiness before opening one.
            let status = await LanguageAvailability().status(from: source, to: target)
            switch status {
            case .installed:
                startTranslationWindow()
            case .supported:
                finish(languagePackUnavailable)
            case .unsupported:
                finish(unsupportedLanguagePair)
            @unknown default:
                finish(unsupportedLanguagePair)
            }
        }
    }

    private func startTranslationWindow() {
        let window = NSWindow(
            contentRect: NSRect(x: -2000, y: -2000, width: 100, height: 100),
            styleMask: [.borderless],
            backing: .buffered,
            defer: false
        )
        window.contentView = NSHostingView(
            rootView: TranslationView(text: text, source: source, target: target, finish: finish)
        )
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

@available(macOS 26.0, *)
private func translateInstalled(
    text: String,
    source: Locale.Language,
    target: Locale.Language
) async {
    // The session determines whether it can translate without requesting downloads.
    let session = TranslationSession(installedSource: source, target: target)
    do {
        let response = try await session.translate(text)
        write(.init(
            text: response.targetText,
            detectedSourceLanguage: response.sourceLanguage.languageCode?.identifier,
            error: nil
        ))
    } catch TranslationError.notInstalled {
        write(languagePackUnavailable)
    } catch TranslationError.unsupportedSourceLanguage,
            TranslationError.unsupportedTargetLanguage,
            TranslationError.unsupportedLanguagePairing {
        write(unsupportedLanguagePair)
    } catch {
        write(.init(
            text: nil,
            detectedSourceLanguage: nil,
            error: error.localizedDescription
        ))
    }
}

@main
private struct Program {
    static func main() {
        do {
            let data = FileHandle.standardInput.readDataToEndOfFile()
            let input = try JSONDecoder().decode(TranslationInput.self, from: data)
            let resolvedSource = input.sourceLanguage == "auto"
                ? detectFallbackSourceLanguage(input.text, excluding: input.targetLanguage)
                : input.sourceLanguage

            guard let resolvedSource, !resolvedSource.isEmpty else {
                write(.init(text: nil, detectedSourceLanguage: nil, error: "无法识别源语言，请手动选择源语言。"))
                return
            }

            let sourceLanguage = Locale.Language(identifier: resolvedSource)
            let targetLanguage = Locale.Language(identifier: input.targetLanguage)

            if #available(macOS 26.0, *) {
                Task {
                    await translateInstalled(
                        text: input.text,
                        source: sourceLanguage,
                        target: targetLanguage
                    )
                    exit(0)
                }
                dispatchMain()
            }

            // Run NSApplication directly on the main thread (outside MainActor/dispatch_main_queue)
            // so SwiftUI .translationTask continuations can resume on MainActor without deadlocking.
            MainActor.assumeIsolated {
                let app = NSApplication.shared
                app.setActivationPolicy(.accessory)
                let delegate = TranslationApplication(
                    text: input.text,
                    source: sourceLanguage,
                    target: targetLanguage
                )
                app.delegate = delegate
                withExtendedLifetime(delegate) {
                    app.run()
                }
            }
        } catch {
            write(.init(text: nil, detectedSourceLanguage: nil, error: "系统翻译请求无效。"))
        }
    }
}
