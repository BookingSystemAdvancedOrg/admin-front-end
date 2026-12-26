/** Hur många som väntar, som en liten pärla: syns inte vid 0 och är "9+" över 9. `label` läses upp ("3 nya"); utan `label` är pärlan bara för ögat (länken runt den säger redan antalet). */
export function CountPill({ count, label }: { count: number; label?: string }) {
  if (count <= 0) return null
  return (
    <span className="count-pill" aria-hidden={label ? undefined : true}>
      <span aria-hidden={label ? true : undefined}>{count > 9 ? '9+' : count}</span>
      {label && <span className="sr-only">{label}</span>}
    </span>
  )
}
