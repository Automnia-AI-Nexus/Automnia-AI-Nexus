import { avatarInitials } from '../../utils/avatarInitials'

export function AvatarFallback({ name, large = false }: { name: string; large?: boolean }) {
  return <span aria-hidden="true" className={`avatar-fallback grid h-full w-full place-items-center bg-[var(--surface-field)] font-semibold tracking-normal text-[var(--text-secondary)] ${large ? 'text-3xl' : 'text-sm'}`}>{avatarInitials(name)}</span>
}
