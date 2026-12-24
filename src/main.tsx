import '@fontsource/barlow/400.css'
import '@fontsource/barlow/500.css'
import '@fontsource/barlow/600.css'
import '@fontsource/barlow-semi-condensed/600.css'
import { createRoot } from 'react-dom/client'
import { App } from './ui/App'
import './ui/style.css'

// A page left open across a release asks for files that are gone. The project is saved, so start again on the new one.
addEventListener('vite:preloadError', (e) => {
  e.preventDefault()
  location.reload()
})

createRoot(document.getElementById('root')!).render(<App />)
