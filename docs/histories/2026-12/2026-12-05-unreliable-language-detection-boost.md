# 调高不可靠语种检测时的用户偏好加权

- 完成日期：2026-12-05

## 结果与改动

- 修改 [src/shared/translation-language.ts](../../../src/shared/translation-language.ts)：新增 `UNRELIABLE_PRIMARY_BOOST`（`0.25`）、`UNRELIABLE_SECONDARY_BOOST`（`0.2`）、`UNRELIABLE_ENGLISH_FALLBACK_BOOST`（`0.15`），并在 `detectLanguage` 加权评分阶段根据 `result.isReliable()` 分档选用权重。
- 修改 [tests/main/translation-language.test.cjs](../../../tests/main/translation-language.test.cjs)：补充 `Tapping` / `tapping` 在 `zh/en` 偏好下的语种检测与目标语言解析回归断言。
- 根因与方案：短拉丁词（如 `Tapping`）在 ELD 中 `isReliable()` 为 `false` 且噪声语种（如 `sv`）原始得分略高于 `en`，原先统一使用的偏好加权（`0.12`）不足以纠偏；仅在 `isReliable() === false` 时提高偏好加权，既可稳定识别为 `en`，又不影响高置信度文本（`isReliable() === true && margin >= 0.15`）的直接返回。

## 验证与剩余事项

- `node --test tests/main/translation-language.test.cjs`：通过（3/3）。
- `npm run typecheck`：通过（`typecheck:node` 与 `typecheck:web` 均无报错）。
- 未验证项与剩余风险：未执行端到端 UI 或其他不相关测试套件；若极端短词本身属于非偏好语言且 ELD 判定为不可靠，偏好加权增大可能略微提高偏向配置语言（或英语）的概率。
