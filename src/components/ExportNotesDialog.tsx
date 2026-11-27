// ===== 导出追番日记弹窗：支持按季度、月份、单个或多个番剧筛选导出 Markdown =====

import { useMemo, useState } from 'react'
import { Download } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { CoverImage } from '@/components/CoverImage'
import { STATUS_LABEL, type NoteEntry, type TrackingItem } from '@/types'
import { cn } from '@/lib/utils'

export interface ExportDiaryEntry extends NoteEntry {
  anime: TrackingItem
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  entries: ExportDiaryEntry[]
}

type GroupMode = 'time' | 'anime'

function monthKeyOf(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-')
  return y && m ? `${y}年${Number(m)}月` : ym
}

function seasonKeyOf(season?: string): string {
  const s = season?.trim()
  return s || 'unknown'
}

function formatSeasonLabel(key: string): string {
  if (key === 'backlog') return '补旧番'
  if (key === 'unknown') return '其他季度'
  const m = /^(\d{4})-(\d{2})$/.exec(key)
  if (m) return `${m[1]}年${Number(m[2])}月新番`
  return key
}

function compareSeasonKeysDesc(a: string, b: string): number {
  const aSpecial = a === 'backlog' || a === 'unknown'
  const bSpecial = b === 'backlog' || b === 'unknown'
  if (aSpecial !== bSpecial) return aSpecial ? 1 : -1
  return b.localeCompare(a)
}

function formatTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function sanitizeFilePart(name: string): string {
  return name.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 28)
}

export function ExportNotesDialog({ open, onOpenChange, entries }: Props) {
  /** 空 Set 表示全部季度 */
  const [selectedSeasons, setSelectedSeasons] = useState<Set<string>>(() => new Set())
  /** 空 Set 表示全部月份 */
  const [selectedMonths, setSelectedMonths] = useState<Set<string>>(() => new Set())
  /** null 表示全选当前可见番剧；非 null 表示用户自定义勾选的番剧 ID 集合 */
  const [selectedAnimeIds, setSelectedAnimeIds] = useState<Set<number> | null>(null)
  const [groupBy, setGroupBy] = useState<GroupMode>('anime')

  // 所有有日记的番剧季度（按季度倒序，补旧番/其他置后）
  const seasonOptions = useMemo(() => {
    const counts = new Map<string, number>()
    for (const e of entries) {
      const sk = seasonKeyOf(e.anime.season)
      counts.set(sk, (counts.get(sk) ?? 0) + 1)
    }
    return Array.from(counts.entries())
      .sort((a, b) => compareSeasonKeysDesc(a[0], b[0]))
      .map(([key, count]) => ({ key, label: formatSeasonLabel(key), count }))
  }, [entries])

  // 所有有日记的月份（按时间倒序）
  const monthOptions = useMemo(() => {
    const counts = new Map<string, number>()
    for (const e of entries) {
      const mk = monthKeyOf(e.createdAt)
      if (!mk) continue
      counts.set(mk, (counts.get(mk) ?? 0) + 1)
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([key, count]) => ({ key, label: formatMonthLabel(key), count }))
  }, [entries])

  // 按已选季度与月份过滤后的日记
  const scopeFiltered = useMemo(() => {
    return entries.filter((e) => {
      if (selectedSeasons.size > 0 && !selectedSeasons.has(seasonKeyOf(e.anime.season))) {
        return false
      }
      if (selectedMonths.size > 0 && !selectedMonths.has(monthKeyOf(e.createdAt))) {
        return false
      }
      return true
    })
  }, [entries, selectedSeasons, selectedMonths])

  // 当前筛选范围内的番剧列表（按最新日记时间倒序）
  const animeOptions = useMemo(() => {
    const map = new Map<number, { anime: TrackingItem; count: number }>()
    for (const e of scopeFiltered) {
      const existing = map.get(e.anime.subjectId)
      if (existing) {
        existing.count += 1
      } else {
        map.set(e.anime.subjectId, { anime: e.anime, count: 1 })
      }
    }
    return Array.from(map.values())
  }, [scopeFiltered])

  const isAnimeSelected = (subjectId: number) =>
    selectedAnimeIds === null || selectedAnimeIds.has(subjectId)

  const selectedAnimeCount = useMemo(
    () => animeOptions.filter((o) => isAnimeSelected(o.anime.subjectId)).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [animeOptions, selectedAnimeIds],
  )

  const exportEntries = useMemo(() => {
    if (selectedAnimeIds === null) return scopeFiltered
    return scopeFiltered.filter((e) => selectedAnimeIds.has(e.anime.subjectId))
  }, [scopeFiltered, selectedAnimeIds])

  const toggleSeason = (key: string) => {
    setSelectedSeasons((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const toggleMonth = (key: string) => {
    setSelectedMonths((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const toggleAnime = (subjectId: number) => {
    setSelectedAnimeIds((prev) => {
      const base = prev === null ? new Set(animeOptions.map((o) => o.anime.subjectId)) : new Set(prev)
      if (base.has(subjectId)) base.delete(subjectId)
      else base.add(subjectId)
      return base
    })
  }

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      setSelectedSeasons(new Set())
      setSelectedMonths(new Set())
      setSelectedAnimeIds(null)
    }
    onOpenChange(nextOpen)
  }

  const handleExport = () => {
    if (exportEntries.length === 0) return

    const sortedSeasons = Array.from(selectedSeasons).sort(compareSeasonKeysDesc)
    const sortedMonths = Array.from(selectedMonths).sort()
    const selectedAnimes = animeOptions
      .filter((o) => isAnimeSelected(o.anime.subjectId))
      .map((o) => o.anime)

    const scopeParts: string[] = []
    if (sortedSeasons.length > 0) {
      scopeParts.push(sortedSeasons.map(formatSeasonLabel).join('、'))
    }
    if (sortedMonths.length > 0) {
      scopeParts.push(sortedMonths.map(formatMonthLabel).join('、'))
    }
    if (selectedAnimeIds !== null && selectedAnimes.length < animeOptions.length) {
      scopeParts.push(
        selectedAnimes.length <= 3
          ? selectedAnimes.map((a) => `《${a.cachedMeta.nameCn}》`).join('、')
          : `${selectedAnimes.length} 部番剧`,
      )
    }
    const scopeText = scopeParts.length > 0 ? scopeParts.join(' · ') : '全部日记'

    const lines: string[] = [
      '# 追番日记',
      '',
      `- 导出时间：${formatTime(new Date().toISOString())}`,
      `- 导出范围：${scopeText}（共 ${exportEntries.length} 条）`,
      '',
    ]

    if (groupBy === 'time') {
      for (const e of exportEntries) {
        const rating = e.anime.myRating > 0 ? ` · 评分 ${e.anime.myRating}/10` : ''
        const ep = e.episode > 0 ? ` · 看到第 ${e.episode} 集` : ''
        lines.push(`## 《${e.anime.cachedMeta.nameCn}》（${STATUS_LABEL[e.anime.status]}${rating}）`)
        lines.push(`- ${formatTime(e.createdAt)}${ep}`)
        lines.push('')
        lines.push(e.text)
        lines.push('')
      }
    } else {
      const grouped = new Map<number, { anime: TrackingItem; items: ExportDiaryEntry[] }>()
      for (const e of exportEntries) {
        const g = grouped.get(e.anime.subjectId)
        if (g) g.items.push(e)
        else grouped.set(e.anime.subjectId, { anime: e.anime, items: [e] })
      }
      for (const { anime, items } of grouped.values()) {
        const rating = anime.myRating > 0 ? ` · 评分 ${anime.myRating}/10` : ''
        lines.push(`## 《${anime.cachedMeta.nameCn}》（${STATUS_LABEL[anime.status]}${rating}）`)
        lines.push('')
        const sorted = [...items].sort((a, b) => {
          if (a.episode !== b.episode) return a.episode - b.episode
          return a.createdAt.localeCompare(b.createdAt)
        })
        for (const e of sorted) {
          const heading = e.episode > 0
            ? `第 ${e.episode} 集 · ${formatTime(e.createdAt)}`
            : formatTime(e.createdAt)
          lines.push(`### ${heading}`)
          lines.push('')
          lines.push(e.text)
          lines.push('')
        }
      }
    }

    const fileParts = ['anime-tracker-notes']
    if (sortedSeasons.length === 1) fileParts.push(sanitizeFilePart(formatSeasonLabel(sortedSeasons[0])))
    if (sortedMonths.length === 1) fileParts.push(sortedMonths[0])
    else if (sortedMonths.length > 1) fileParts.push(`${sortedMonths[0]}_${sortedMonths[sortedMonths.length - 1]}`)
    if (selectedAnimes.length === 1 && (selectedAnimeIds !== null || animeOptions.length === 1)) {
      fileParts.push(sanitizeFilePart(selectedAnimes[0].cachedMeta.nameCn))
    }
    if (sortedSeasons.length === 0 && sortedMonths.length === 0) {
      fileParts.push(new Date().toISOString().slice(0, 10))
    }

    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${fileParts.join('-')}.md`
    a.click()
    URL.revokeObjectURL(url)
    toast.success(`已导出 ${exportEntries.length} 条追番日记`)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="flex max-h-[85vh] flex-col overflow-hidden sm:max-w-xl">
        <DialogHeader className="shrink-0">
          <DialogTitle className="pr-6">导出追番日记（Markdown）</DialogTitle>
          <DialogDescription>
            可按季度、月份、番剧自由组合筛选，或直接导出全部。
          </DialogDescription>
        </DialogHeader>

        <div className="min-w-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden py-1 text-sm">
          {/* 季度多选 */}
          {seasonOptions.length > 0 && (
            <div className="min-w-0 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">按季度筛选</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {selectedSeasons.size === 0 ? '全部季度' : `已选 ${selectedSeasons.size} 个季度`}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedSeasons(new Set())}
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-xs transition-colors',
                    selectedSeasons.size === 0
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground',
                  )}
                >
                  全部季度
                </button>
                {seasonOptions.map((s) => {
                  const active = selectedSeasons.has(s.key)
                  return (
                    <button
                      key={s.key}
                      type="button"
                      onClick={() => toggleSeason(s.key)}
                      className={cn(
                        'rounded-full border px-2.5 py-1 text-xs transition-colors',
                        active
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground',
                      )}
                    >
                      {s.label}
                      <span className={cn('ml-1', active ? 'opacity-80' : 'text-muted-foreground/70')}>
                        {s.count}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {/* 月份多选 */}
          {monthOptions.length > 0 && (
            <div className="min-w-0 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">按记录月份筛选</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {selectedMonths.size === 0 ? '全部月份' : `已选 ${selectedMonths.size} 个月`}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedMonths(new Set())}
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-xs transition-colors',
                    selectedMonths.size === 0
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground',
                  )}
                >
                  全部月份
                </button>
                {monthOptions.map((m) => {
                  const active = selectedMonths.has(m.key)
                  return (
                    <button
                      key={m.key}
                      type="button"
                      onClick={() => toggleMonth(m.key)}
                      className={cn(
                        'rounded-full border px-2.5 py-1 text-xs transition-colors',
                        active
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground',
                      )}
                    >
                      {m.label}
                      <span className={cn('ml-1', active ? 'opacity-80' : 'text-muted-foreground/70')}>
                        {m.count}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {/* 番剧多选 */}
          <div className="min-w-0 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">
                按番剧筛选
                <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                  （{selectedAnimeCount}/{animeOptions.length} 部）
                </span>
              </span>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-xs"
                  onClick={() => setSelectedAnimeIds(null)}
                  disabled={selectedAnimeCount === animeOptions.length}
                >
                  全选
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-xs"
                  onClick={() => setSelectedAnimeIds(new Set())}
                  disabled={selectedAnimeCount === 0}
                >
                  清空
                </Button>
              </div>
            </div>

            {animeOptions.length === 0 ? (
              <p className="rounded-md border border-dashed py-6 text-center text-xs text-muted-foreground">
                当前筛选条件下暂无日记记录
              </p>
            ) : (
              <div className="max-h-56 space-y-1 overflow-y-auto overflow-x-hidden rounded-md border p-1.5">
                {animeOptions.map(({ anime, count }) => {
                  const checked = isAnimeSelected(anime.subjectId)
                  return (
                    <div
                      key={anime.subjectId}
                      className="group flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent/50"
                    >
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 overflow-hidden">
                        <Checkbox
                          checked={checked}
                          onCheckedChange={() => toggleAnime(anime.subjectId)}
                        />
                        <CoverImage
                          src={anime.cachedMeta.cover}
                          alt={anime.cachedMeta.nameCn}
                          className="h-9 w-6 shrink-0 rounded-sm"
                        />
                        <span className="min-w-0 flex-1 truncate font-medium" title={anime.cachedMeta.nameCn}>
                          {anime.cachedMeta.nameCn}
                        </span>
                        <Badge variant="outline" className="shrink-0 text-[10px]">
                          {count} 条
                        </Badge>
                      </label>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-6 shrink-0 px-1.5 text-xs text-muted-foreground opacity-0 transition-opacity hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100"
                        onClick={() => setSelectedAnimeIds(new Set([anime.subjectId]))}
                      >
                        只选这部
                      </Button>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* 排版方式 */}
          <div className="space-y-1.5 border-t pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">导出排版方式</span>
              <div className="flex shrink-0 gap-1.5" role="group" aria-label="导出排版方式">
                <Button
                  type="button"
                  size="sm"
                  variant={groupBy === 'anime' ? 'default' : 'outline'}
                  aria-pressed={groupBy === 'anime'}
                  className="h-7 px-2.5 text-xs"
                  onClick={() => setGroupBy('anime')}
                >
                  按番剧 · 从第 1 集起
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={groupBy === 'time' ? 'default' : 'outline'}
                  aria-pressed={groupBy === 'time'}
                  className="h-7 px-2.5 text-xs"
                  onClick={() => setGroupBy('time')}
                >
                  按时间倒序
                </Button>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              {groupBy === 'anime'
                ? '每部番剧独立成章，内部按集数从第 1 集到最后一集正序排列。'
                : '不区分番剧，按写下日记的时间从新到旧逐条排列。'}
            </p>
          </div>
        </div>

        <DialogFooter className="shrink-0 items-center sm:justify-between">
          <span className="text-xs text-muted-foreground">
            将导出 {exportEntries.length} 条日记
          </span>
          <div className="flex shrink-0 gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button type="button" onClick={handleExport} disabled={exportEntries.length === 0}>
              <Download className="size-3.5" />
              导出 Markdown
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
