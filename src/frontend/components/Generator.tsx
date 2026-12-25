import { useState } from 'react'
import type { GeneratorResult, Language, LocatorCheck } from '../../shared/types'
import { validateClassName } from '../../shared/validation'
import '../styles/Generator.css'

export function Generator() {
  const [html, setHtml] = useState('')
  const [url, setUrl] = useState('')
  const [className, setClassName] = useState('')
  const [language, setLanguage] = useState<Language>('typescript')
  const [result, setResult] = useState<GeneratorResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [tab, setTab] = useState<'code' | 'test' | 'setup'>('code')
  const [copied, setCopied] = useState(false)
  const [generatedFrom, setGeneratedFrom] = useState('')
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

    if (!html.trim()) {
      setError('Please paste HTML content')
      return
    }

    if (!className.trim()) {
      setError('Please enter a class name')
      return
    }

    const invalidName = validateClassName(className)
    if (invalidName) {
      setError(invalidName)
      return
    }

    setLoading(true)
    const request = JSON.stringify({ html, className, language })

    try {
      const controller = new AbortController()
      const timeoutId = setTimeout(() => controller.abort(), 30000)

      const response = await fetch('/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: request,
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

  const handleCopy = async () => {
    if (result) {
      const text = tab === 'code' ? result.code : result.exampleTest
      try {
        await navigator.clipboard.writeText(text)
        setCopied(true)
        setTimeout(() => setCopied(false), 2000)
      } catch (err) {
        console.error('Failed to copy:', err)
      }
    }
  }

  const handleDownload = () => {
    if (result) {
      const text = result.code
      const blob = new Blob([text], { type: 'text/plain' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = result.fileName
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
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
        body: generatedFrom,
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

    if (!url.trim()) {
      setError('Please enter a URL')
      return
    }

    setLoading(true)

    try {
      const controller = new AbortController()
      const timeoutId = setTimeout(() => controller.abort(), 30000)

      const response = await fetch('/api/fetch-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: url.trim() }),
        signal: controller.signal,
      })

      clearTimeout(timeoutId)

      if (!response.ok) {
        const data = await response.json()
        throw new Error(data.error || 'Failed to fetch URL')
      }

      const data = await response.json()
      setHtml(data.html)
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
          <label htmlFor="url">Load from URL (Optional)</label>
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
          <p className="help-text">or paste HTML manually below</p>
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
        {error && <div className="error-message">{error}</div>}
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

          <pre className="code-output">
            <code>
              {tab === 'code' && result.code}
              {tab === 'test' && result.exampleTest}
              {tab === 'setup' && result.projectStructure}
            </code>
          </pre>

          <div className="button-group">
            {tab !== 'setup' && (
              <button
                onClick={handleCopy}
                className={`btn btn-primary ${copied ? 'copied' : ''}`}
              >
                {copied ? '✓ Copied' : 'Copy to Clipboard'}
              </button>
            )}
            {tab === 'code' && (
              <button onClick={handleDownload} className="btn btn-secondary">
                Download {result.fileName}
              </button>
            )}
          </div>

          {tab === 'code' && result.locators.length > 0 && (
            <div className="check-section">
              <h3>🧪 Check Locators Against Your HTML</h3>
              <p className="help-text">
                Opens the pasted HTML in Chromium on this computer, without scripts or network access, and counts
                the elements that each locator matches. Your live website is not visited.
              </p>
              <button onClick={handleCheckLocators} disabled={checking} className="btn btn-secondary btn-small">
                {checking ? 'Checking...' : 'Check Locators'}
              </button>

              {checkError && <div className="check-result error" role="alert">{checkError}</div>}
              {checks && (
                <div className={`check-result ${problems === 0 ? 'success' : 'error'}`} role="status">
                  {problems === 0
                    ? `All ${checks.length} locator(s) match exactly one element.`
                    : `${problems} of ${checks.length} locator(s) do not match exactly one element.`}
                  <ul>
                    {checks.map(({ name, code, count }) => (
                      <li key={name}>
                        {count === 1 ? '✅' : '❌'} {name}: {count} match{count === 1 ? '' : 'es'} <code>{code}</code>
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
