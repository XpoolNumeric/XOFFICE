import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './utils/customAlert.js'
import App from './App.jsx'
import { initCapacitor } from './utils/capacitor.js'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Initialize Capacitor native plugins after React mount
initCapacitor()


