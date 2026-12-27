import 'katex/dist/katex.min.css'
import './app.css'
import './doc.css'
import { createRoot } from 'react-dom/client'
import { loadPrefs } from '../platform/prefs'
import { App } from './App'
import { session } from './session'

await loadPrefs()
const params = new URLSearchParams(location.search)
const file = params.get('file')
const view = params.get('view')

if (file && /^file:\/\//i.test(file)) void session.openUrl(file + location.hash)
else session.set({ phase: 'home', dialog: view === 'settings' ? 'settings' : view === 'guide' ? 'guide' : null })

createRoot(document.getElementById('root')!).render(<App />)
