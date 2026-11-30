import { AppRuntime } from '../app-runtime'
import { DictionaryController } from './dictionary'
import { DictionaryEntryController } from './dictionary-entry'
import { DictionaryNoteController } from './dictionary-note'
import { DictionaryViewController } from './dictionary-view'
import { CustomCssEditorController } from './custom-css-editor'
import { EmbedBrowserController } from './embed-browser'
import { OnlineDictionaryController } from './online-dictionary'
import { AiController } from './ai'
import { AppController } from './app'
import { ExternalExcerptController } from './external-excerpt'
import { QueryHistoryController } from './query-history'
import { SearchPopoverController } from './search-popover'
import { SelectionToolbarController } from './selection-toolbar'
import { SelectionExplanationController } from './selection-explanation'
import { TranslationController } from './translation'
import { ScreenshotTranslationController } from './screenshot-translation'
import { SilentOcrController } from './silent-ocr'
import { TtsController } from './tts'
import { OcrController } from './ocr'
import { WordCaptureController } from './word-capture'
import { WordLookupController } from './word-lookup'
import { WordbookController } from './wordbook'
import { WordbookTagController } from './wordbook-tag'
import { KeyboardController } from './keyboard'
import { BrowseWordsController } from './browse-words'
import { TouchBarController } from './touch-bar'
import { WebServerController } from './web-server'

export const registerIPCHandlers = (appRuntime: AppRuntime): void => {
  const translationController = new TranslationController(appRuntime)

  const controllers = [
    new AiController(appRuntime),
    new ExternalExcerptController(appRuntime),
    new TtsController(appRuntime),
    new OcrController(appRuntime),
    new AppController(appRuntime),
    new DictionaryEntryController(appRuntime),
    new DictionaryNoteController(appRuntime),
    new DictionaryController(appRuntime),
    new CustomCssEditorController(appRuntime),
    new DictionaryViewController(appRuntime),
    new EmbedBrowserController(appRuntime),
    new OnlineDictionaryController(appRuntime),
    new QueryHistoryController(appRuntime),
    new KeyboardController(appRuntime),
    new SearchPopoverController(appRuntime),
    new SelectionExplanationController(appRuntime),
    translationController,
    new ScreenshotTranslationController(appRuntime),
    new SilentOcrController(appRuntime),
    new SelectionToolbarController(appRuntime, translationController),
    new WordCaptureController(appRuntime),
    new WordLookupController(appRuntime),
    new WordbookController(appRuntime),
    new WordbookTagController(appRuntime),
    new BrowseWordsController(appRuntime),
    new TouchBarController(appRuntime),
    new WebServerController(appRuntime)
  ]

  controllers.forEach((controller) => controller.mount())
  appRuntime.restartOcrShortcuts()
  appRuntime.restartScreenshotTranslationShortcut()
  appRuntime.restartSilentOcrShortcut()
}
