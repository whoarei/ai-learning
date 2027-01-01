import { useEffect, useRef, type ReactNode } from 'react'
import { useStudio } from './workspace'
import { X } from 'lucide-react'
export function Modal({
  title,
  children,
  close,
  compact = false,
  large = false,
  locked = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  compact?: boolean
  large?: boolean
  locked?: boolean
}) {
  const { toast } = useStudio()
  const openedWith = useRef(toast)
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={large ? 'hub-dialog' : compact ? 'compact' : ''}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="modal">
        <header>
          <h2>{title}</h2>
          <button className="icon" disabled={locked} onClick={close} aria-label="关闭">
            <X />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {toast && toast !== openedWith.current && (
          <div className={'modal-notice ' + (toast.bad ? 'bad' : '')}>{toast.message}</div>
        )}
      </div>
    </dialog>
  )
}
