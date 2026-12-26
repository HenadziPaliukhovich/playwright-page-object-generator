import { useCallback, useEffect, useRef, useState } from 'react'
import type { ProjectInfo } from '../shared/types'
import { messageOf } from './api'
import { Generator, type Opened } from './components/Generator'
import { Help } from './components/Help'
import { Project } from './components/Project'

function App() {
  const [view, setView] = useState<'create' | 'project'>('create')
  // null: the app was started without a project
  const [project, setProject] = useState<ProjectInfo | null>(null)
  const [projectError, setProjectError] = useState('')
  const [opened, setOpened] = useState<Opened | null>(null)
  const help = useRef<HTMLDialogElement>(null)

  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/project')
      const data = await response.json()
      if (!response.ok) throw new Error(data.error)
      setProject(data)
      setProjectError('')
    } catch (error) {
      setProjectError(messageOf(error))
    }
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  return (
    <>
      <header className="app-header">
        <h1>Page Object Generator <span className="for">for Playwright</span></h1>
        {project && (
          <nav aria-label="Views">
            <button aria-current={view === 'create' ? 'page' : undefined} onClick={() => setView('create')}>Create</button>
            <button aria-current={view === 'project' ? 'page' : undefined} onClick={() => setView('project')}>
              Project <span className="count">{project.pages.length}</span>
            </button>
          </nav>
        )}
        <button className="btn quiet" onClick={() => help.current?.showModal()}>Help</button>
      </header>
      <main>
        {projectError && <div className="message error" role="alert">{projectError}</div>}
        {/* Both views stay in the page, so that nothing is lost when the user switches */}
        <div hidden={view !== 'create'}>
          <Generator project={project} opened={opened} onProjectChange={refresh} />
        </div>
        {project && (
          <div hidden={view !== 'project'}>
            <Project
              project={project}
              onOpen={(next) => {
                setOpened(next)
                setView('create')
              }}
              onCreate={() => setView('create')}
            />
          </div>
        )}
      </main>
      <Help dialog={help} />
    </>
  )
}

export default App
