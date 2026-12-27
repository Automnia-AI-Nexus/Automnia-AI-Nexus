import { createContext } from 'react'

export const ArtifactAgentContext = createContext<string | undefined>(undefined)

export const AuthoredMessage = createContext(false)
