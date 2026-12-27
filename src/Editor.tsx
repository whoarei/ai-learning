import { useEffect, useRef } from 'react'
import {
  keymap,
  EditorView,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  drawSelection,
} from '@codemirror/view'
import { EditorState } from '@codemirror/state'
import { bracketMatching, syntaxHighlighting, HighlightStyle, indentOnInput } from '@codemirror/language'
import { javascript } from '@codemirror/lang-javascript'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { tags as t } from '@lezer/highlight'

const colors = HighlightStyle.define([
  { tag: [t.keyword, t.modifier], color: '#ceadfc' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: '#84cbfc' },
  { tag: [t.propertyName, t.name], color: '#dee7f0' },
  { tag: [t.bool, t.number, t.null], color: '#ffbc85' },
  { tag: [t.string, t.regexp, t.special(t.string)], color: '#98dfbc' },
  { tag: [t.operator, t.punctuation], color: '#b2c5d6' },
  { tag: t.comment, color: '#8b9daf' },
  { tag: [t.className, t.typeName, t.constant(t.name)], color: '#ffce8a' },
])
const design = EditorView.theme(
  {
    '&': { height: '100%', backgroundColor: '#172332', color: '#dfebf7' },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': {
      fontFamily: 'var(--mono)',
      lineHeight: '1.85',
      fontSize: '14px',
      overflow: 'auto',
    },
    '.cm-content': { padding: '15px 0 40px', caretColor: '#e8f0fb' },
    '.cm-line': { padding: '0 14px 0 10px' },
    '.cm-gutters': {
      backgroundColor: '#172332',
      border: 'none',
      color: '#8393a4',
      minWidth: '38px',
      fontSize: '13px',
    },
    '.cm-lineNumbers .cm-gutterElement': { minWidth: '36px', padding: '0 7px 0 6px' },
    '.cm-activeLine,.cm-activeLineGutter': { backgroundColor: '#ffffff0a' },
    '.cm-activeLineGutter': { color: '#b9c8d2' },
    '.cm-cursor': { borderLeft: '1.6px solid #fff' },
    '.cm-matchingBracket': { color: '#71dfca', background: '#4ecaac30' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
      backgroundColor: '#385674 !important',
    },
  },
  { dark: true },
)

export function Editor({
  value,
  change,
  name,
  onRun,
  onTest,
}: {
  value: string
  change: (s: string) => void
  name: string
  onRun: () => void
  onTest?: () => void
}) {
  const box = useRef<HTMLDivElement>(null),
    view = useRef<EditorView | null>(null)
  const props = useRef({ value, change, onRun, onTest })
  props.current = { value, change, onRun, onTest }
  useEffect(() => {
    const editor = new EditorView({
      parent: box.current!,
      state: EditorState.create({
        doc: props.current.value,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightSpecialChars(),
          history(),
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          javascript(),
          syntaxHighlighting(colors),
          design,
          EditorView.lineWrapping,
          highlightActiveLine(),
          EditorView.contentAttributes.of({
            'aria-label': name,
            'data-testid': 'code-editor',
            spellcheck: 'false',
          }),
          keymap.of([
            {
              key: 'Mod-Enter',
              run: () => {
                props.current.onRun()
                return true
              },
            },
            {
              key: 'Mod-Shift-Enter',
              run: () => {
                ;(props.current.onTest || props.current.onRun)()
                return true
              },
            },
            ...closeBracketsKeymap,
            ...defaultKeymap,
            ...historyKeymap,
            indentWithTab,
          ]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) props.current.change(u.state.doc.toString())
          }),
        ],
      }),
    })
    view.current = editor
    return () => {
      view.current = null
      editor.destroy()
    }
  }, [name])
  useEffect(() => {
    const ed = view.current
    if (ed && ed.state.doc.toString() !== value)
      ed.dispatch({ changes: { from: 0, to: ed.state.doc.length, insert: value } })
  }, [value])
  return <div ref={box} className="cm-host" />
}
