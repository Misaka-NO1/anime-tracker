// ===== 我的追番页：状态 Tab + 季度筛选 + 排序 + 进度 +1 + 状态流转 =====

import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowUpDown, CalendarRange, CloudDownload, Minus, Plus, Search, Star, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { BangumiImportDialog } from '@/components/BangumiImportDialog'
import { CoverImage } from '@/components/CoverImage'
import { DetailDialog } from '@/components/DetailDialog'
import { useConfirm } from '@/components/ConfirmProvider'
import { cancelPrefetchSubject, schedulePrefetchSubject } from '@/lib/bangumi'
import { weekdayLabel } from '@/lib/season'
import { useStore } from '@/store/useStore'
import { STATUS_LABEL, type TrackingItem, type WatchStatus } from '@/types'

const TAB_ORDER: WatchStatus[] = ['watching', 'want', 'watched', 'dropped']

type SortMode = 'added-desc' | 'updated-desc' | 'rating-desc' | 'rating-asc' | 'weekday-asc'

const SORT_LABELS: Record<SortMode, string> = {
  'added-desc': '按添加时间（最新）',
  'updated-desc': '按最近更新 / 日记',
  'rating-desc': '按评分（高 → 低）',
  'rating-asc': '按评分（低 → 高）',
  'weekday-asc': '按更新日（周一 → 周日）',
}

function formatSeasonLabel(seasonId: string): string {
  if (seasonId === 'backlog') return '补旧番'
  const m = /^(\d{4})-(\d{2})$/.exec(seasonId)
  if (m) return `${m[1]}年${Number(m[2])}月新番`
  return seasonId || '未分类'
}

function timestampOf(iso?: string): number {
  if (!iso) return 0
  const t = Date.parse(iso)
  return Number.isNaN(t) ? 0 : t
}

function lastActiveTime(item: TrackingItem): number {
  let latest = timestampOf(item.addedAt)
  for (const note of item.notes ?? []) {
    const t = timestampOf(note.createdAt)
    if (t > latest) latest = t
  }
  return latest
}

function compareItems(a: TrackingItem, b: TrackingItem, sortBy: SortMode): number {
  if (sortBy === 'rating-desc') {
    if (a.myRating !== b.myRating) return b.myRating - a.myRating
    return timestampOf(b.addedAt) - timestampOf(a.addedAt)
  }
  if (sortBy === 'rating-asc') {
    // 未评分（0）始终沉底
    if (a.myRating === 0 && b.myRating === 0) return timestampOf(b.addedAt) - timestampOf(a.addedAt)
    if (a.myRating === 0) return 1
    if (b.myRating === 0) return -1
    if (a.myRating !== b.myRating) return a.myRating - b.myRating
    return timestampOf(b.addedAt) - timestampOf(a.addedAt)
  }
  if (sortBy === 'updated-desc') {
    const diff = lastActiveTime(b) - lastActiveTime(a)
    if (diff !== 0) return diff
    return b.subjectId - a.subjectId
  }
  if (sortBy === 'weekday-asc') {
    const wa = a.cachedMeta.airWeekday ?? 99
    const wb = b.cachedMeta.airWeekday ?? 99
    if (wa !== wb) return wa - wb
    return timestampOf(b.addedAt) - timestampOf(a.addedAt)
  }
  return timestampOf(b.addedAt) - timestampOf(a.addedAt)
}

export default function WatchingPage() {
  const { data, incProgress, decProgress, updateTracking } = useStore()
  const confirm = useConfirm()
  const navigate = useNavigate()
  const [detailId, setDetailId] = useState<number | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [seasonFilter, setSeasonFilter] = useState<string>('all')
  const [sortBy, setSortBy] = useState<SortMode>('added-desc')

  const seasonOptions = useMemo(() => {
    const counts = new Map<string, number>()
    for (const item of data.tracking) {
      const key = item.season || 'backlog'
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return Array.from(counts.entries())
      .sort(([a], [b]) => {
        if (a === 'backlog') return 1
        if (b === 'backlog') return -1
        return b.localeCompare(a)
      })
      .map(([id, count]) => ({ id, label: formatSeasonLabel(id), count }))
  }, [data.tracking])

  const activeSeason =
    seasonFilter === 'all' || seasonOptions.some((o) => o.id === seasonFilter)
      ? seasonFilter
      : 'all'

  const hasFilter = query.trim().length > 0 || activeSeason !== 'all'

  const filteredSortedByStatus = useMemo(() => {
    const q = query.trim().toLowerCase()
    const grouped: Record<WatchStatus, TrackingItem[]> = {
      watching: [],
      want: [],
      watched: [],
      dropped: [],
    }
    for (const item of data.tracking) {
      if (activeSeason !== 'all' && (item.season || 'backlog') !== activeSeason) continue
      if (
        q &&
        !item.cachedMeta.nameCn.toLowerCase().includes(q) &&
        !item.cachedMeta.name.toLowerCase().includes(q)
      ) {
        continue
      }
      grouped[item.status].push(item)
    }
    for (const s of TAB_ORDER) {
      grouped[s].sort((a, b) => compareItems(a, b, sortBy))
    }
    return grouped
  }, [data.tracking, activeSeason, query, sortBy])

  const handleInc = async (item: TrackingItem) => {
    const { reachedTotal, promotedToWatching } = incProgress(item.subjectId)
    if (promotedToWatching) {
      toast.success(`已自动将《${item.cachedMeta.nameCn}》移入「在看」`, {
        action: {
          label: '撤销',
          onClick: () => updateTracking(item.subjectId, { status: 'want' }),
        },
      })
    }
    if (
      reachedTotal &&
      (await confirm({
        title: `《${item.cachedMeta.nameCn}》已到达总集数`,
        description: '是否标记为「看完」？',
        confirmText: '标记为看完',
      }))
    ) {
      updateTracking(item.subjectId, { status: 'watched' })
      toast.success('已标记为看完 🎉')
    }
  }

  const renderCard = (item: TrackingItem) => {
    const total = item.cachedMeta.totalEpisodes
    const percent = total > 0 ? Math.min(100, Math.round((item.progress / total) * 100)) : 0
    return (
      <Card
        key={item.subjectId}
        className="flex flex-row gap-3 p-3 transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-md"
        onMouseEnter={() => schedulePrefetchSubject(item.subjectId)}
        onMouseLeave={() => cancelPrefetchSubject(item.subjectId)}
      >
        <button onClick={() => setDetailId(item.subjectId)} className="shrink-0">
          <CoverImage
            src={item.cachedMeta.cover}
            alt={item.cachedMeta.nameCn}
            className="aspect-[3/4] w-20 rounded-md"
          />
        </button>

        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <button
            className="line-clamp-2 min-h-10 text-left text-sm font-medium hover:underline"
            onClick={() => setDetailId(item.subjectId)}
            title={item.cachedMeta.nameCn}
          >
            {item.cachedMeta.nameCn}
          </button>

          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>
              {item.progress}/{total > 0 ? total : '?'}
            </span>
            {item.cachedMeta.airWeekday && (
              <span>· {weekdayLabel(item.cachedMeta.airWeekday)}更新</span>
            )}
            {item.myRating > 0 && (
              <span className="flex items-center gap-0.5">
                · <Star className="star-icon size-3" />
                {item.myRating}
              </span>
            )}
          </div>

          {total > 0 ? (
            <Progress value={percent} className="h-1.5" />
          ) : (
            <div className="h-1.5 rounded-full bg-muted" title="连载中，总集数未知" />
          )}

          <div className="mt-auto flex items-center gap-2 pt-1">
            <Button size="sm" variant="outline" onClick={() => handleInc(item)}>
              <Plus className="size-3.5" /> +1
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={item.progress <= 0}
              onClick={() => decProgress(item.subjectId)}
              title="点错了就 -1"
            >
              <Minus className="size-3.5" />
            </Button>
            <Select
              value={item.status}
              onValueChange={(v) => updateTracking(item.subjectId, { status: v as WatchStatus })}
            >
              <SelectTrigger className="h-8 w-24 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(STATUS_LABEL) as WatchStatus[]).map((s) => (
                  <SelectItem key={s} value={s}>
                    {STATUS_LABEL[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </Card>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold tracking-tight">我的追番</h1>
        <Button size="sm" variant="outline" onClick={() => setImportOpen(true)}>
          <CloudDownload className="size-4" />
          从 Bangumi 导入
        </Button>
      </div>
      {data.tracking.length === 0 ? (
        <div className="space-y-3 py-20 text-center text-muted-foreground">
          <p>还没有追任何番。</p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button variant="outline" onClick={() => setImportOpen(true)}>
              <CloudDownload className="size-4" />
              从 Bangumi 账号一键导入
            </Button>
            <Button variant="link" onClick={() => navigate('/season')}>
              去本季新番挑几部 →
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
              <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索我的追番（中/日文名）"
                className="pl-8 pr-8"
              />
              {query && (
                <button
                  className="absolute top-1/2 right-1 -translate-y-1/2 rounded p-1.5 text-muted-foreground hover:text-foreground"
                  onClick={() => setQuery('')}
                  aria-label="清除搜索"
                >
                  <X className="size-4" />
                </button>
              )}
            </div>

            <Select value={activeSeason} onValueChange={setSeasonFilter}>
              <SelectTrigger className="w-44" aria-label="按季度筛选">
                <div className="flex min-w-0 items-center gap-1.5">
                  <CalendarRange className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate">
                    <SelectValue />
                  </span>
                </div>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部季度（{data.tracking.length}）</SelectItem>
                {seasonOptions.map((opt) => (
                  <SelectItem key={opt.id} value={opt.id}>
                    {opt.label}（{opt.count}）
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={sortBy} onValueChange={(v) => setSortBy(v as SortMode)}>
              <SelectTrigger className="w-48" aria-label="排序方式">
                <div className="flex min-w-0 items-center gap-1.5">
                  <ArrowUpDown className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate">
                    <SelectValue />
                  </span>
                </div>
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(SORT_LABELS) as SortMode[]).map((mode) => (
                  <SelectItem key={mode} value={mode}>
                    {SORT_LABELS[mode]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {hasFilter && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setQuery('')
                  setSeasonFilter('all')
                }}
              >
                重置筛选
              </Button>
            )}
          </div>

          <Tabs defaultValue="watching">
            <TabsList>
              {TAB_ORDER.map((s) => {
                const count = filteredSortedByStatus[s].length
                return (
                  <TabsTrigger key={s} value={s}>
                    {STATUS_LABEL[s]}
                    {count > 0 && <span className="ml-1 text-xs text-muted-foreground">{count}</span>}
                  </TabsTrigger>
                )
              })}
            </TabsList>
            {TAB_ORDER.map((s) => {
              const items = filteredSortedByStatus[s]
              return (
                <TabsContent key={s} value={s}>
                  {items.length === 0 ? (
                    <div className="space-y-2 py-16 text-center text-sm text-muted-foreground">
                      <p>
                        {hasFilter
                          ? `「${STATUS_LABEL[s]}」里没有符合当前筛选条件的番`
                          : `「${STATUS_LABEL[s]}」里还没有番`}
                      </p>
                      {hasFilter && (
                        <Button
                          size="sm"
                          variant="link"
                          onClick={() => {
                            setQuery('')
                            setSeasonFilter('all')
                          }}
                        >
                          重置筛选查看全部
                        </Button>
                      )}
                    </div>
                  ) : (
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {items.map(renderCard)}
                    </div>
                  )}
                </TabsContent>
              )
            })}
          </Tabs>
        </>
      )}

      <DetailDialog
        subjectId={detailId}
        open={detailId !== null}
        onOpenChange={(o) => !o && setDetailId(null)}
      />
      <BangumiImportDialog open={importOpen} onOpenChange={setImportOpen} />
    </div>
  )
}
