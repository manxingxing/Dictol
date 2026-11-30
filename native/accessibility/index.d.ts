export interface AccessibleText {
  text?: string
  offset?: number
  word: string
  x: number
  y: number
  width: number
  height: number
}

export interface AccessibleLookup {
  result?: AccessibleText
  failure?: string
}

export interface AccessibleSelection {
  text: string
  start: number
  end: number
  programName: string
}

export interface AccessibleSelectionLookup {
  result?: AccessibleSelection
  failure?: string
}

/** Read the focused application's selection and bounded surrounding text. Offsets are UTF-16. */
export declare function readAccessibleSelection(): Promise<AccessibleSelectionLookup>

/** Read a word and its bounds; includeContext also returns text and its UTF-16 offset. */
export declare function readAccessibleText(
  x: number,
  y: number,
  includeContext?: boolean
): Promise<AccessibleLookup>
