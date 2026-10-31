import { useEffect, useRef } from 'react'
import { Smartphone, ChevronDown, Check, RefreshCw, Loader2 } from 'lucide-react'
import { useStore, set, get } from '../store'
import { pickDevice, pickScheme, refreshIos } from '../ios'

// Title-bar chip for iOS projects: "MyApp › iPhone 18 Pro". Opens a menu to choose scheme and Simulator device.
export default function SimulatorPicker() {
  const ios = useStore((s) => s.ios)
  const host = useRef<HTMLDivElement>(null)
  const open = ios.menuOpen
  const setOpen = (menuOpen: boolean) => set({ ios: { ...get().ios, menuOpen } })

  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => !host.current?.contains(e.target as Node) && setOpen(false)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('mousedown', away)
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('mousedown', away)
      window.removeEventListener('keydown', esc)
    }
  }, [open])

  if (!ios.project) return null
  const device = ios.devices.find((d) => d.udid === ios.udid)
  // devices arrive newest iOS first: group them under their runtime
  const runtimes = [...new Set(ios.devices.map((d) => d.runtime))]

  return (
    <div className="sim-picker" ref={host}>
      <button className={'sim-chip' + (open ? ' on' : '')} title="Choose the scheme and Simulator that Run uses" onClick={() => setOpen(!open)}>
        <Smartphone size={13} />
        <span className="sim-scheme">{ios.scheme ?? 'No scheme'}</span>
        <span className="sim-sep">›</span>
        <span className="sim-device">{device?.name ?? 'No simulator'}</span>
        {ios.loading ? <Loader2 size={12} className="spin" /> : <ChevronDown size={12} />}
      </button>
      {open && (
        <div className="sim-menu">
          <div className="sim-menu-head">Scheme</div>
          {ios.schemes.length === 0 && <div className="sim-menu-empty">No schemes found</div>}
          {ios.schemes.map((s) => (
            <button key={s} className="sim-item" onClick={() => pickScheme(s)}>
              <span className="sim-check">{s === ios.scheme && <Check size={13} />}</span>
              {s}
            </button>
          ))}
          {runtimes.map((rt) => (
            <div key={rt}>
              <div className="sim-menu-head">Simulator · {rt}</div>
              {ios.devices
                .filter((d) => d.runtime === rt)
                .map((d) => (
                  <button
                    key={d.udid}
                    className="sim-item"
                    onClick={() => {
                      pickDevice(d.udid)
                      setOpen(false)
                    }}
                  >
                    <span className="sim-check">{d.udid === ios.udid && <Check size={13} />}</span>
                    {d.name}
                    {d.booted && <span className="sim-booted">running</span>}
                  </button>
                ))}
            </div>
          ))}
          {ios.devices.length === 0 && <div className="sim-menu-empty">No iPhone or iPad simulators installed</div>}
          <button className="sim-item sim-refresh" onClick={() => refreshIos()}>
            <span className="sim-check">
              <RefreshCw size={12} />
            </span>
            Reload schemes and simulators
          </button>
        </div>
      )}
    </div>
  )
}
