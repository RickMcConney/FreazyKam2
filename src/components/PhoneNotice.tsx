// NOT ON A PHONE. The screen is too small to draw on, and too small to run a machine from: a missed
// tap jogs the wrong way, and STOP has to be found without looking. Drawing and simulating can be
// looked at all the same; the Machine step cannot be used (nor can it connect, machineStore).
import { useState } from 'react'
import { OctagonX, Tablet } from 'lucide-react'
import { Button, Modal } from '../ui'
import { useUIStore } from '../store/uiStore'
import { isPhone } from '../util/phone'

export function PhoneNotice() {
  const [open, setOpen] = useState(isPhone)
  if (!open) return null
  const close = () => setOpen(false)
  return (
    <Modal label="Use a tablet or a computer" onClose={close} backdropCloses={false} className="mx-4 max-w-[360px] p-5 flex flex-col gap-3">
      <Tablet size={24} className="text-icon" />
      <h2 className="text-title text-primary">Use a tablet or a computer</h2>
      <p className="text-body text-secondary">FreazyKam does not fit on a phone. You can look around, but parts of it will be out of reach.</p>
      <p className="text-body text-secondary">The Machine step is off here: a CNC machine is not safe to run from a screen this small.</p>
      <Button onClick={close} className="self-start">Look around</Button>
    </Modal>
  )
}

/** In the Machine step's place. */
export function PhoneMachine() {
  return (
    <div className="h-full flex flex-col items-center justify-center gap-3 px-8 text-center">
      <OctagonX size={28} className="text-danger" />
      <h2 className="text-title text-primary">No machine control on a phone</h2>
      <p className="text-body text-secondary max-w-[320px]">A missed tap on a screen this small can crash the tool or hurt someone. Use a tablet or a computer beside the machine.</p>
      <Button onClick={() => useUIStore.getState().setStep('design')}>Back to Design</Button>
    </div>
  )
}
