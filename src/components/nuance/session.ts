import { createContext } from 'react'

export const NuanceSession = createContext<{
  active: string | null
  open: (id: string) => void
  anchor: (element: HTMLDivElement | null) => void
}>({ active: null, open: () => {}, anchor: () => {} })
