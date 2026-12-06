// 2.1: Model seçimi için geçmiş görevlerden GERÇEKLEŞEN maliyet ve önbellek verimliliği (performance:report).
// Katalog fiyatı tahmindir; bu veri bu bilgisayarda gerçekten yapılan görevlerden gelir. Veri yoksa gösterilmez.
import { useEffect, useState } from 'react'
import type { ModelPerfRow } from '@shared/types'
import { call } from './api'

const TTL_MS = 60_000
let cache: { at: number; rows: Map<string, ModelPerfRow> } | null = null
let inflight: Promise<Map<string, ModelPerfRow>> | null = null

const keyOf = (providerId: string, modelId: string): string => `${providerId}|${modelId}`

async function load(): Promise<Map<string, ModelPerfRow>> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.rows
  inflight ??= call('performance:report', { filters: {} })
    .then((r) => {
      const rows = new Map(r.rows.map((x) => [keyOf(x.providerId, x.modelId), x] as const))
      cache = { at: Date.now(), rows }
      return rows
    })
    .catch(() => new Map<string, ModelPerfRow>())
    .finally(() => {
      inflight = null
    })
  return inflight
}

/** Model başına geçmiş performans satırları (sağlayıcı|model anahtarıyla) */
export function useModelHistory(): Map<string, ModelPerfRow> {
  const [rows, setRows] = useState<Map<string, ModelPerfRow>>(cache?.rows ?? new Map())
  useEffect(() => {
    let live = true
    void load().then((r) => live && setRows(r))
    return () => {
      live = false
    }
  }, [])
  return rows
}

export function historyOf(rows: Map<string, ModelPerfRow>, providerId: string, modelId: string): ModelPerfRow | null {
  const r = rows.get(keyOf(providerId, modelId))
  return r && r.tasks > 0 ? r : null
}
