import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { WorkspaceShell } from '../ui/WorkspaceShell'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WorkspaceShell surface="options" />
  </StrictMode>,
)
