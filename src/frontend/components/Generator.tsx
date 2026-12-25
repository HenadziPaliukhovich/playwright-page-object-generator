import { strToU8, zipSync } from 'fflate'
import { useState } from 'react'
import type { GeneratorOptions, GeneratorResult, Language, LoadedPage, LocatorCheck } from '../../shared/types'
import { validateClassName, validatePageUrl } from '../../shared/validation'
import { ElementList } from './ElementList'
import '../styles/Generator.css'

interface GenerateRequest extends GeneratorOptions {
  html: string
  className: string
  language: Language
}

export function Generator() {
  const [html, setHtml] = useState('')
  const [url, setUrl] = useState('')
  const [className, setClassName] = useState('')
  const [language, setLanguage] = useState<Language>('typescript')
  const [result, setResult] = useState<GeneratorResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [tab, setTab] = useState<'code' | 'test' | 'elements' | 'setup'>('code')
  const [copied, setCopied] = useState(false)
  const [generatedFrom, setGeneratedFrom] = useState<GenerateRequest | null>(null)
  const [allowLocal, setAllowLocal] = useState(false)
  const [loadedPage, setLoadedPage] = useState<LoadedPage | null>(null)
  const [updating, setUpdating] = useState(false)
  // Choice of the user until the class has been generated again
  const [pendingExclude, setPendingExclude] = useState<number[] | null>(null)
  const [updateError, setUpdateError] = useState('')
  const [checks, setChecks] = useState<LocatorCheck[] | null>(null)
  const [checkError, setCheckError] = useState('')
  const [checking, setChecking] = useState(false)

  const problems = checks?.filter(({ count }) => count !== 1).length ?? 0

  const handleGenerate = async () => {
    setError('')
    setResult(null)
    setCopied(false)
    setChecks(null)
    setCheckError('')
    setUpdateError('')

    if (!html.trim()) {
      setError('Please paste HTML content')
      return
    }

    if (!className.trim()) {
      setError('Please enter a class name')
      return
    }

    const pageUrl = url.trim()
    const invalid = validateClassName(className) ?? (pageUrl ? validatePageUrl(pageUrl) : null)
    if (invalid) {
      setError(invalid)
      return
    }

    // Names and choices belong to the elements of one page, so they are kept only as long as the HTML is the same
    const { names, exclude } = generatedFrom?.html === html ? generatedFrom : {}

    setLoading(true)
    try {
      await generate({ html, className, language, pageUrl, names, exclude })
    } catch (err) {
      if (err instanceof Error) {
        if (err.name === 'AbortError') {
          setError('Request timed out. The HTML may be too large or the server is slow.')
        } else {
          setError(err.message)
        }
      } else {
        setError('Unknown error')
      }
    } finally {
      setLoading(false)
    }
  }

  const generate = async (request: GenerateRequest) => {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 30000)

    const response = await fetch('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal: controller.signal,
    })

    clearTimeout(timeoutId)

    if (!response.ok) {
      const data = await response.json()
      throw new Error(data.error || 'Failed to generate')
    }

    const data: GeneratorResult = await response.json()
    setResult(data)
    setGeneratedFrom(request)
  }

  // Generates the class again with other names or elements
  const updateElements = async (changes: GeneratorOptions) => {
    if (!generatedFrom) return
    setUpdateError('')
    setChecks(null)
    setCheckError('')
    setUpdating(true)
    setPendingExclude(changes.exclude ?? null)
    try {
      await generate({ ...generatedFrom, ...changes })
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : 'Failed to update the class')
    } finally {
      setUpdating(false)
      setPendingExclude(null)
    }
  }

  const handleRename = (id: number, name: string) => {
    const { [id]: _, ...names } = generatedFrom?.names ?? {}
    // An empty name brings back the generated one
    updateElements({ names: name ? { ...names, [id]: name } : names })
  }

  const handleToggle = (ids: number[], included: boolean) => {
    const others = (generatedFrom?.exclude ?? []).filter((id) => !ids.includes(id))
    updateElements({ exclude: included ? others : [...others, ...ids] })
  }

  const handleCopy = async () => {
    if (result) {
      const text = tab === 'code' ? result.code : tab === 'test' ? result.exampleTest : result.projectStructure
      try {
        await navigator.clipboard.writeText(text)
        setCopied(true)
        setTimeout(() => setCopied(false), 2000)
      } catch (err) {
        console.error('Failed to copy:', err)
      }
    }
  }

  const download = (content: BlobPart, fileName: string, type: string) => {
    const blob = new Blob([content], { type })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = fileName
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  // The class and the example test are the first two files of the project
  const currentFile = result && (tab === 'code' ? result.files[0] : tab === 'test' ? result.files[1] : null)
  const currentFileName = currentFile?.path.split('/').pop()

  const handleDownloadProject = () => {
    if (result) {
      const files = result.files.map(({ path, content }) => [`playwright-tests/${path}`, strToU8(content)])
      download(zipSync(Object.fromEntries(files)), 'playwright-tests.zip', 'application/zip')
    }
  }

  const handleReset = () => {
    setHtml('')
    setUrl('')
    setClassName('')
    setResult(null)
    setError('')
    setCopied(false)
    setChecks(null)
    setCheckError('')
    setLoadedPage(null)
    setGeneratedFrom(null)
    setUpdateError('')
  }

  const handleCheckLocators = async () => {
    setChecks(null)
    setCheckError('')
    setChecking(true)

    try {
      // The HTML may have been edited since, so check what the class was generated from
      const response = await fetch('/api/check-locators', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(generatedFrom),
      })

      const data = await response.json()
      if (!response.ok) {
        throw new Error(data.error || 'Failed to check locators')
      }
      setChecks(data.results)
    } catch (err) {
      setCheckError(err instanceof Error ? err.message : 'Failed to check locators')
    } finally {
      setChecking(false)
    }
  }

  const handleFetchUrl = async () => {
    setError('')
    setCopied(false)
    setLoadedPage(null)

    if (!url.trim()) {
      setError('Please enter a URL')
      return
    }

    setLoading(true)

    try {
      const controller = new AbortController()
      const timeoutId = setTimeout(() => controller.abort(), 60000)

      const response = await fetch('/api/fetch-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: url.trim(), allowLocal }),
        signal: controller.signal,
      })

      clearTimeout(timeoutId)

      if (!response.ok) {
        const data = await response.json()
        throw new Error(data.error || 'Failed to fetch URL')
      }

      const data: LoadedPage = await response.json()
      setHtml(data.html)
      setLoadedPage(data)
      setError('')
    } catch (err) {
      if (err instanceof Error) {
        if (err.name === 'AbortError') {
          setError('Request timed out. The website may be slow or unreachable.')
        } else {
          setError(err.message)
        }
      } else {
        setError('Unknown error')
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="generator">
      <div className="panel input-panel">
        <h2>Input</h2>

        <div className="form-group">
          <label htmlFor="url">Page Address</label>
          <div className="url-input-group">
            <input
              id="url"
              type="text"
              placeholder="https://example.com/page"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              disabled={loading}
            />
            <button
              onClick={handleFetchUrl}
              disabled={loading || !url.trim()}
              className="btn btn-secondary btn-small"
            >
              {loading ? 'Fetching...' : 'Fetch'}
            </button>
          </div>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={allowLocal}
              onChange={(e) => setAllowLocal(e.target.checked)}
              disabled={loading}
            />
            Allow pages on this computer (localhost)
          </label>
          <p className="help-text">
            Fetch opens the page in Chromium and reads its elements after its scripts have run. Or paste HTML below:
            then the address is used only in the example test.
          </p>
          {loadedPage && (
            <div className="check-result success" role="status">
              Page loaded. {className.trim() ? 'Click Generate.' : 'Enter a class name and click Generate.'}
            </div>
          )}
          {loadedPage && loadedPage.warnings.length > 0 && (
            <div className="warning-message">{loadedPage.warnings.join(' ')}</div>
          )}
        </div>

        <div className="form-group">
          <label htmlFor="language">Language</label>
          <select
            id="language"
            value={language}
            onChange={(e) => setLanguage(e.target.value as Language)}
            disabled={loading}
          >
            <option value="typescript">TypeScript (Recommended)</option>
            <option value="python">Python</option>
            <option value="javascript">JavaScript</option>
          </select>
        </div>

        <div className="form-group">
          <label htmlFor="className">Class Name *</label>
          <input
            id="className"
            type="text"
            placeholder="e.g. LoginPage"
            value={className}
            onChange={(e) => setClassName(e.target.value)}
            disabled={loading}
          />
        </div>

        <div className="form-group">
          <label htmlFor="html">HTML *</label>
          <textarea
            id="html"
            placeholder="Paste your HTML here or use 'Fetch' above..."
            value={html}
            onChange={(e) => setHtml(e.target.value)}
            disabled={loading}
            rows={12}
          />
        </div>

        <div className="button-group">
          <button
            onClick={handleGenerate}
            disabled={loading || checking || !html.trim() || !className.trim()}
            className="btn btn-primary"
          >
            {loading ? (
              <>
                <span className="spinner"></span> Generating...
              </>
            ) : (
              'Generate'
            )}
          </button>
          <button
            onClick={handleReset}
            disabled={loading || checking}
            className="btn btn-secondary"
          >
            Reset
          </button>
        </div>

        {loading && <div className="loading-message">Processing your HTML... This may take a few seconds for large files.</div>}
        {error && <div className="error-message" role="alert">{error}</div>}
      </div>

      {result && (
        <div className="panel output-panel">
          <div className="output-header">
            <h2>Generated Output</h2>
            <div className="output-tabs">
              <button
                className={`tab ${tab === 'code' ? 'active' : ''}`}
                onClick={() => setTab('code')}
              >
                Page Object
              </button>
              <button
                className={`tab ${tab === 'test' ? 'active' : ''}`}
                onClick={() => setTab('test')}
              >
                Test File
              </button>
              <button
                className={`tab ${tab === 'elements' ? 'active' : ''}`}
                onClick={() => setTab('elements')}
              >
                Elements
              </button>
              <button
                className={`tab ${tab === 'setup' ? 'active' : ''}`}
                onClick={() => setTab('setup')}
              >
                Setup Guide
              </button>
            </div>
          </div>

          {result.warnings.length > 0 && (
            <div className="warning-message">
              <strong>Warnings:</strong>
              <ul>
                {result.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="stat-row">
            <span>Elements found: {result.elementCount} | Locators generated: {result.locatorsGenerated}</span>
          </div>

          {updateError && <div className="error-message" role="alert">{updateError}</div>}

          {tab === 'test' && !generatedFrom?.pageUrl && (
            <p className="help-text">
              The test opens https://example.com. Enter the page address on the left and generate again to test your page.
            </p>
          )}

          {tab === 'elements' ? (
            <ElementList
              elements={result.elements.map((element) =>
                pendingExclude ? { ...element, included: !pendingExclude.includes(element.id) } : element
              )}
              disabled={updating || checking}
              onRename={handleRename}
              onToggle={handleToggle}
            />
          ) : (
            <pre className="code-output">
              <code>
                {tab === 'code' && result.code}
                {tab === 'test' && result.exampleTest}
                {tab === 'setup' && result.projectStructure}
              </code>
            </pre>
          )}

          <div className="button-group">
            {tab !== 'elements' && (
              <button
                onClick={handleCopy}
                className={`btn btn-primary ${copied ? 'copied' : ''}`}
              >
                {copied ? '✓ Copied' : 'Copy to Clipboard'}
              </button>
            )}
            {currentFile && (
              <button onClick={() => download(currentFile.content, currentFileName!, 'text/plain')} className="btn btn-secondary">
                Download {currentFileName}
              </button>
            )}
            <button onClick={handleDownloadProject} className="btn btn-secondary">
              Download project (.zip)
            </button>
          </div>

          {tab === 'code' && result.locators.length > 0 && (
            <div className="check-section">
              <h3>🧪 Check Locators Against Your HTML</h3>
              <p className="help-text">
                Opens the HTML on the left in Chromium on this computer, without scripts or network access, and counts
                the elements that each locator matches. Your live website is not visited.
              </p>
              <button onClick={handleCheckLocators} disabled={checking || updating} className="btn btn-secondary btn-small">
                {checking ? 'Checking...' : 'Check Locators'}
              </button>

              {checkError && <div className="check-result error" role="alert">{checkError}</div>}
              {checks && (
                <div className={`check-result ${problems === 0 ? 'success' : 'error'}`} role="status">
                  {problems === 0
                    ? `All ${checks.length} locator(s) match exactly one element.`
                    : `${problems} of ${checks.length} locator(s) do not match exactly one element.`}
                  <ul>
                    {checks.map(({ name, code, count, hidden }) => (
                      <li key={name}>
                        {count === 1 ? '✅' : '❌'} {name}: {count} match{count === 1 ? '' : 'es'} <code>{code}</code>
                        {hidden && ' (hidden when the page opens)'}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
