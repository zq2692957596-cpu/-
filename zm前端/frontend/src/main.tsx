import React from 'react'
import ReactDOM from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import App from './App'
import { ThemeProvider } from '@/theme/ThemeProvider'
import { BackendProvider } from '@/hooks/useBackend'
import { ResearchTaskProvider } from '@/hooks/useResearchTask'
import { DataProvider } from '@/hooks/useData'
import './styles/global.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <HashRouter>
      <ThemeProvider>
        <BackendProvider>
          <ResearchTaskProvider>
            <DataProvider>
              <App />
            </DataProvider>
          </ResearchTaskProvider>
        </BackendProvider>
      </ThemeProvider>
    </HashRouter>
  </React.StrictMode>,
)
