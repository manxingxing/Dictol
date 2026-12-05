import { Fragment, useState } from 'react'
import { Check, LoaderCircle, Quote, ScanSearch } from 'lucide-react'

import { Button } from '@/components/ui/button'
import type { SelectionExplanationPayload } from '../../../shared/selection-explanation'
import { splitSentenceWithTargetWord } from './context-highlight'
import { ExplanationStarButton } from './ExplanationWordActions'
import { PronunciationButton } from './PronunciationButton'
import { SelectionExplanationHeader } from './SelectionExplanationHeader'
import { DictionaryResultButton } from './DictionaryResultButton'

export function OcrAiExplanation({
  payload
}: {
  payload: SelectionExplanationPayload
}): React.JSX.Element {
  const [saveAttempt, setSaveAttempt] = useState<{
    requestId: number
    state: 'saving' | 'saved' | 'error'
  } | null>(null)
  const saveState = saveAttempt?.requestId === payload.requestId ? saveAttempt.state : 'idle'
  const explanation = payload.ocrExplanation
  const ocrSentence = payload.ocrSentence ?? ''
  const hasOcrText = Boolean(payload.word && ocrSentence)
  const sentenceSegments = hasOcrText ? splitSentenceWithTargetWord(ocrSentence, payload.word) : []

  const save = async (): Promise<void> => {
    setSaveAttempt({ requestId: payload.requestId, state: 'saving' })
    try {
      await window.dictolSelectionExplanation.saveOcrExplanationAsExcerpt(payload.requestId)
      setSaveAttempt({ requestId: payload.requestId, state: 'saved' })
    } catch (error) {
      console.error('Failed to save OCR explanation', error)
      setSaveAttempt({ requestId: payload.requestId, state: 'error' })
    }
  }

  return (
    <>
      <SelectionExplanationHeader
        title="语境查词"
        icon={<ScanSearch aria-hidden="true" className="size-4 shrink-0" />}
        pinned={payload.pinned}
      >
        <PronunciationButton word={payload.word} />
        {payload.canReturnToDictionary && <DictionaryResultButton requestId={payload.requestId} />}
        <ExplanationStarButton payload={payload} />
        <Button
          aria-label={saveState === 'saved' ? '已保存到摘抄与笔记' : '保存到摘抄与笔记'}
          className="no-drag size-7 shrink-0 disabled:opacity-100"
          disabled={!explanation || saveState === 'saving' || saveState === 'saved'}
          onClick={() => void save()}
          size="icon"
          title={saveState === 'error' ? '保存失败，点击重试' : '保存到摘抄与笔记'}
          type="button"
          variant="ghost"
        >
          {saveState === 'saving' ? (
            <LoaderCircle className="animate-spin" />
          ) : saveState === 'saved' ? (
            <Check />
          ) : (
            <Quote className={saveState === 'error' ? 'text-destructive' : ''} />
          )}
        </Button>
      </SelectionExplanationHeader>
      {hasOcrText ? (
        <main className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto py-3.5">
          <section className="shrink-0 px-5">
            <h1 className="select-text wrap-anywhere text-[25px] leading-tight font-bold tracking-tight">
              <span className="font-serif">{payload.word}</span>
              {payload.state === 'content' && explanation?.phonetic && (
                <span className="ms-2 inline-block max-w-full text-sm leading-snug font-normal tracking-normal text-foreground/75">
                  {explanation.phonetic}
                </span>
              )}
            </h1>
            {payload.state === 'content' && explanation ? (
              <div className="mt-2">
                <p className="select-text wrap-anywhere text-base leading-snug font-semibold">
                  {explanation.wordMeaning}
                </p>
                {explanation.usage && (
                  <div className="mt-2 flex items-baseline gap-3">
                    <span className="shrink-0 text-xs font-medium text-foreground/75">用法</span>
                    <p className="min-w-0 select-text wrap-anywhere text-[13px] leading-snug text-foreground/85">
                      {explanation.usage}
                    </p>
                  </div>
                )}
              </div>
            ) : payload.state === 'loading' ? (
              <div aria-busy="true" aria-label="正在解释原句" className="mt-3 space-y-2.5">
                <div className="ocr-explanation-skeleton h-[18px] w-3/5 rounded-[5px]" />
                <div className="ocr-explanation-skeleton h-[14px] w-4/5 rounded-[5px]" />
              </div>
            ) : (
              <p className="mt-2.5 text-sm leading-6 text-destructive">
                {payload.message ?? 'AI 解释失败，请检查 AI 服务配置后重试。'}
              </p>
            )}
          </section>
          <section className="ocr-explanation-context mx-3 shrink-0 rounded-xl px-3.5 pt-1.5 pb-3.5">
            <div className="mb-1.5 flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
              <div className="flex flex-wrap items-center gap-x-2">
                <h2 className="text-foreground/75">原句语境</h2>
                {payload.state === 'loading' && (
                  <span className="inline-flex items-center gap-1 font-normal text-primary">
                    <LoaderCircle className="size-3 animate-spin" />
                    正在解析…
                  </span>
                )}
              </div>
              <PronunciationButton
                activeText="停止"
                className="-mr-1.5 [&_svg]:size-3.5"
                idleText="朗读"
                label="朗读原句"
                word={ocrSentence}
              />
            </div>
            <blockquote className="ocr-context-quote select-text font-serif wrap-anywhere text-[13px] leading-[1.4]">
              {sentenceSegments.map((segment, index) =>
                segment.highlighted ? (
                  <mark className="ocr-context-highlight" key={index}>
                    {segment.text}
                  </mark>
                ) : (
                  <Fragment key={index}>{segment.text}</Fragment>
                )
              )}
            </blockquote>
            {payload.state === 'content' && explanation ? (
              <p className="mt-2.5 border-t border-border pt-2 select-text wrap-anywhere text-sm leading-snug">
                {explanation.sentenceMeaning}
              </p>
            ) : payload.state === 'loading' ? (
              <div
                aria-hidden="true"
                className="ocr-explanation-skeleton mt-2.5 h-[15px] w-3/4 rounded-[5px]"
              />
            ) : null}
          </section>
        </main>
      ) : (
        <main className="flex min-h-0 flex-1 items-center justify-center p-8 text-center">
          {payload.state === 'loading' ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" />
              正在识别屏幕文字…
            </div>
          ) : (
            <div>
              <p className="text-sm font-medium">悬停 AI 解释失败</p>
              <p className="mt-2 text-xs leading-5 text-muted-foreground">
                {payload.message ?? '请检查 AI 服务配置后重试。'}
              </p>
            </div>
          )}
        </main>
      )}
    </>
  )
}
