import type { BureauApi } from '../shared/types'

declare global {
  interface Window {
    readonly bureau: BureauApi
  }
}
