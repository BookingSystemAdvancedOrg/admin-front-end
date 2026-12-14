import { Toaster } from '@booqy/brand'
import './toast.css'

/**
 * Notiserna (toast() från @booqy/brand, som Presentkort, Evenemang, Kön och
 * Radera evenemang använder): en kvittolapp nere i mitten ovanför menyn i
 * telefonen och nere till höger på datorn. Matas in på 200 ms (--e-out); högst
 * tre syns, de äldre krymper lite bakom. Försvinner av sig själva, väntar när
 * pekaren eller fokus är på dem; fel läses upp direkt (role=alert).
 * Monteras en gång i skalet (AdminLayout).
 */
export function Toasts() {
  return <Toaster label="Aviseringar" dismissLabel="Stäng" />
}
