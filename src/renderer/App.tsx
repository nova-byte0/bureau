import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import type { AppConfig } from '../shared/types'

function VaultStatus({ config }: { readonly config: AppConfig | null }): ReactElement {
  if (config === null) return <p className="status">Reading settings…</p>
  if (config.vaultPath === null) return <p className="status">No vault chosen yet.</p>
  return (
    <p className="status">
      Vault <code>{config.vaultPath}</code>
    </p>
  )
}

export function App(): ReactElement {
  const [config, setConfig] = useState<AppConfig | null>(null)

  useEffect(() => {
    let cancelled = false
    const load = async (): Promise<void> => {
      const next = await window.bureau.getConfig()
      if (!cancelled) setConfig(next)
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <main className="shell">
      <h1 className="wordmark">Bureau</h1>
      <p className="tagline">You dump; it organises.</p>
      <VaultStatus config={config} />
    </main>
  )
}
