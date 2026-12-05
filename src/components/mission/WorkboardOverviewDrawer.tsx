import { Drawer } from 'vaul'
import { XIcon } from '@phosphor-icons/react/dist/csr/X'
import type { WorkboardTask } from '../../api/workboard'
import WorkboardOverview from './WorkboardOverview'

export default function WorkboardOverviewDrawer({ tasks, missionNames, onClose }: { tasks: WorkboardTask[]; missionNames: Map<string, string>; onClose: () => void }) {
  return <Drawer.Root open onOpenChange={(open) => { if (!open) onClose() }}>
    <Drawer.Portal>
      <Drawer.Overlay className="fixed inset-0 z-[100] bg-black/70" />
      <Drawer.Content className="fixed inset-x-0 bottom-0 z-[101] flex max-h-[85dvh] flex-col rounded-t-2xl border border-white/10 bg-[#1b1e21] text-slate-100 shadow-2xl outline-none">
        <div aria-hidden="true" className="mx-auto mt-3 h-1 w-10 rounded-full bg-slate-500" />
        <header className="flex items-start justify-between gap-3 border-b border-white/10 px-4 py-4">
          <div><Drawer.Title className="text-base font-semibold">Task overview</Drawer.Title><Drawer.Description className="mt-1 text-sm text-slate-400">Search and sort the workboard. Full task actions remain on the cards.</Drawer.Description></div>
          <Drawer.Close aria-label="Close task overview" className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-white/10 text-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-200"><XIcon size={18} weight="bold" aria-hidden="true" /></Drawer.Close>
        </header>
        <div className="min-h-0 overflow-auto px-4 pb-6"><WorkboardOverview tasks={tasks} missionNames={missionNames} /></div>
      </Drawer.Content>
    </Drawer.Portal>
  </Drawer.Root>
}
