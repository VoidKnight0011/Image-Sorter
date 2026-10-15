import { useState } from 'react'
import './App.css'

function App() {
  const [status, setStatus] = useState('Idle')

  async function move(route: string) {
    try {
      setStatus('Working...')
      const res = await fetch(route, { method: 'POST' })
      const data = await res.json()
    } catch {
      setStatus('Could not reach the server')
    }
  }

  return (
    // Set as grid: Header being Row 1 and Section being Row 2
    <main className="w-full h-dvh grid grid-rows-[auto_1fr] bg-blue-500">
      {/* Header; */}
      <header className="w-full bg-white">
        {/* Header: Duplicates/Refresh/Sort */}
        <nav>
          <p>Hello</p>
        </nav>

        {/*  */}
      </header>

      {/* Content */}
      <section>
        {/* Content: Sort */}
        {/* Content: Duplicate */}
      </section>
    </main>
  )
}

export default App