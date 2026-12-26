import { memo } from 'react'

// Colors for more code than this would make the page slow
const MAX_LENGTH = 80_000

const TOKEN = /(\/\/.*|#.*|\/\*[^]*?\*\/)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|\b(import|from|export|class|extends|constructor|protected|readonly|async|await|return|const|let|new|get|if|else|type|def|self|this|True|False|None|undefined|true|false|not|is|pass)\b/g

/** Source code with colors for comments, strings and keywords. */
export const Code = memo(function Code({ text, label }: { text: string; label: string }) {
  return (
    <pre className="code-output" tabIndex={0} role="region" aria-label={label}>
      <code>{text.length > MAX_LENGTH ? text : highlight(text)}</code>
    </pre>
  )
})

function highlight(text: string) {
  const parts = []
  let end = 0
  for (const match of text.matchAll(TOKEN)) {
    parts.push(text.slice(end, match.index))
    const name = match[1] ? 'comment' : match[2] ? 'string' : 'keyword'
    parts.push(<span key={match.index} className={`token-${name}`}>{match[0]}</span>)
    end = match.index + match[0].length
  }
  return [...parts, text.slice(end)]
}
