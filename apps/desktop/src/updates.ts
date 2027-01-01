import { useCallback, useEffect, useRef, useState } from 'react'
import { Channel, invoke } from '@tauri-apps/api/core'
import { msg } from './api'

type Info = { version: string; installed: boolean }
type Offer = { version: string; notes: string }
type Transfer = { downloaded: number; total: number | null; installing: boolean }
type Phase =
  'idle' | 'checking' | 'current' | 'available' | 'saving' | 'downloading' | 'installing' | 'error'
const preference = 'studio.checkUpdatesOnLaunch'

export function useAppUpdates(flush: () => Promise<void>) {
  const [info, setInfo] = useState<Info>()
  const [offer, setOffer] = useState<Offer>()
  const [phase, setPhase] = useState<Phase>('idle')
  const [error, setError] = useState('')
  const [transfer, setTransfer] = useState<Transfer>()
  const [automatic, setAutomatic] = useState(() => localStorage.getItem(preference) === 'yes')
  const installing = useRef(false)
  const checking = useRef(false)
  const started = useRef(false)

  const check = useCallback(async () => {
    if (checking.current || installing.current) return
    checking.current = true
    setPhase('checking')
    setError('')
    setOffer(undefined)
    try {
      const found = await invoke<Offer | null>('check_update')
      setOffer(found ?? undefined)
      setPhase(found ? 'available' : 'current')
    } catch (e) {
      setError(msg(e))
      setPhase('error')
    } finally {
      checking.current = false
    }
  }, [])

  useEffect(() => {
    if (started.current) return
    started.current = true
    void invoke<Info>('update_info')
      .then(setInfo)
      .catch((e) => {
        setError(msg(e))
        setPhase('error')
      })
    if (automatic) void check()
  }, [automatic, check])

  const install = async () => {
    if (installing.current || checking.current || !offer) return
    installing.current = true
    setTransfer(undefined)
    setPhase('saving')
    try {
      await flush()
      setPhase('downloading')
      const progress = new Channel<Transfer>()
      progress.onmessage = (value) => {
        if (!installing.current) return
        setTransfer(value)
        if (value.installing) setPhase('installing')
      }
      // On Windows a successful handoff exits this process and NSIS relaunches the installed app.
      await invoke('install_update', { version: offer.version, progress })
    } catch (e) {
      setError(msg(e))
      setPhase('error')
      setOffer(undefined)
      installing.current = false
    }
  }

  const autoCheck = (enabled: boolean) => {
    localStorage.setItem(preference, enabled ? 'yes' : 'no')
    setAutomatic(enabled)
  }
  return { info, offer, phase, error, transfer, automatic, autoCheck, check, install, installing }
}
