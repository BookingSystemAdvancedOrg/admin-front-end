import { KDS_SOURCE_KEY, KDS_STATION_KEY } from '../../shared/storageRegistry'

/** Köksskärmens station och källa, ihågkomna på den här enheten. */
const read = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
const write = (key: string, value: string | null) => {
  try {
    if (value) localStorage.setItem(key, value)
    else localStorage.removeItem(key)
  } catch {
    /* ingen lagring: valet gäller tills sidan laddas om */
  }
}

export const kdsStation = () => read(KDS_STATION_KEY)
export const kdsSource = () => read(KDS_SOURCE_KEY)
export const saveKdsStation = (station: string) => write(KDS_STATION_KEY, station)
export const saveKdsSource = (source: string | null) => write(KDS_SOURCE_KEY, source)
